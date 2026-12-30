// The sandbox the Seraph Agent runs model-written code in.
//
// It is a separate process on purpose. Nothing the model writes can reach the
// agent's memory, its files or its network: this process is started with
// Node's permission model, which denies the file system, the network and
// child processes, and the model code itself runs in a vm context with no
// process, no require, no fetch and no dynamic import.
//
// The subtle part is the boundary between realms. A vm context has its own
// intrinsics - its own Object, its own Function - and the setting that
// stops code being built from strings only governs ITS realm. Any HOST
// object that the model can touch carries a prototype chain that ends at
// the HOST's Function constructor, and that one is not restricted: calling
// it hands the model code the host's process, its require and its
// environment.
//
// So no host object is ever let into the sandbox. Every tool result comes
// back as a JSON string and is parsed again on the other side of the
// boundary, which makes it a fresh object belonging to the sandbox's own
// realm. The tool functions themselves live in a closure that the model
// cannot see. The only thing the model can reach is its own realm's
// intrinsics, which are governed by the codeGeneration setting.
//
// The only way out is the pipe. The code asks for a tool, the request travels
// to the agent over stdout, the agent decides whether to run it - the
// approvals gate and all - and the answer comes back over stdin.
//
// The protocol is JSON-RPC 2.0, one message per line, in both directions.
//
//   agent   -> sandbox  {"jsonrpc":"2.0","id":1,"method":"codemode/execute","params":{...}}
//   sandbox -> agent    {"jsonrpc":"2.0","id":2,"method":"tool/call","params":{...}}
//   agent   -> sandbox  {"jsonrpc":"2.0","id":2,"result":{"ok":true,"text":"..."}}
//   sandbox -> agent    {"jsonrpc":"2.0","id":1,"result":{"value":"...","logs":[...]}}

import vm from "node:vm";
import readline from "node:readline";

// --------------------------------------------------------------- hardening
// Everything below happens before any model code exists. The order matters:
// the environment goes first, because that is where the model's key is.

for (const key of Object.keys(process.env)) delete process.env[key];
process.env.SANDBOX = "1";

// The process members that could reach the machine. Killing processes and
// loading native modules are the two that matter; the rest close doors.
for (const member of ["kill", "abort", "binding", "dlopen", "chdir", "umask", "exit", "mainModule", "module", "argv", "execArgv"]) {
  try {
    process[member] = undefined;
  } catch {
    // A member that refuses to be replaced was never there to begin with.
  }
}

// stdout is the protocol channel, so the sandbox's own logging goes to
// stderr. A stray line on stdout would be read as a message.
const toStderr = (message) => {
  try {
    process.stderr.write(`${message}\n`);
  } catch {
    // There is nowhere left to complain to.
  }
};
console.log = toStderr;
console.error = toStderr;
console.warn = toStderr;
console.info = toStderr;
console.debug = toStderr;

// ------------------------------------------------------------------ the wire

let nextRequestId = 1000;
const waiting = new Map();

const write = (message) => {
  process.stdout.write(`${JSON.stringify(message)}\n`);
};

const send = (method, params) => {
  const id = nextRequestId++;
  const settled = new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
  });
  write({ jsonrpc: "2.0", id, method, params });
  return settled;
};

const answer = (id, result) => write({ jsonrpc: "2.0", id, result });
const fault = (id, message) => write({ jsonrpc: "2.0", id, error: { code: -32000, message } });

// ------------------------------------------------------------- normalising
//
// The model may write a function, an expression, a block of statements or
// something with a markdown fence around it. All of them have to end up as
// one expression that evaluates to a function, which the sandbox then calls.
//
// This mirrors what Cloudflare's Code Mode does with the code it is given.

const stripCodeFences = (code) => {
  const fenced = code.match(/^\s*```[^\n]*\n([\s\S]*?)\n?```\s*$/);
  return fenced ? fenced[1] : code;
};

// Whether the text is valid JavaScript on its own. Compiling is safe;
// running it is not, so it is only ever compiled.
const compiles = (text) => {
  try {
    new vm.Script(`(${text}\n)`);
    return true;
  } catch {
    return false;
  }
};

const STATEMENT_KEYWORDS = /^(async\s+function|function|class|const|let|var|if|for|while|do|switch|try|return|throw|import|export|break|continue|debugger|with)\b/;

// The places a top-level statement ends. Braces, brackets and parentheses
// are counted so that a semicolon inside them does not count, and strings
// and comments are stepped over so that a semicolon inside one does not
// either.
const topLevelCuts = (source) => {
  const cuts = [];
  let depth = 0;
  let index = 0;
  let mode = "code";
  while (index < source.length) {
    const here = source[index];
    const next = source[index + 1];
    if (mode === "code") {
      if (here === "/" && next === "/") {
        mode = "line";
        index += 2;
        continue;
      }
      if (here === "/" && next === "*") {
        mode = "block";
        index += 2;
        continue;
      }
      if (here === '"') {
        mode = "double";
        index += 1;
        continue;
      }
      if (here === "'") {
        mode = "single";
        index += 1;
        continue;
      }
      if (here === "`") {
        mode = "template";
        index += 1;
        continue;
      }
      if (here === "(" || here === "[" || here === "{") {
        depth += 1;
        index += 1;
        continue;
      }
      if (here === ")" || here === "]" || here === "}") {
        depth -= 1;
        index += 1;
        continue;
      }
      if (here === ";" && depth === 0) {
        cuts.push(index);
      }
      index += 1;
      continue;
    }
    if (mode === "line") {
      if (here === "\n") mode = "code";
      index += 1;
      continue;
    }
    if (mode === "block") {
      if (here === "*" && next === "/") {
        mode = "code";
        index += 2;
        continue;
      }
      index += 1;
      continue;
    }
    if (mode === "double" || mode === "single") {
      if (here === "\\") {
        index += 2;
        continue;
      }
      if ((mode === "double" && here === '"') || (mode === "single" && here === "'")) mode = "code";
      index += 1;
      continue;
    }
    if (mode === "template") {
      if (here === "\\") {
        index += 2;
        continue;
      }
      if (here === "`") mode = "code";
      index += 1;
    }
  }
  return cuts;
};

const ARROW = /^(async\s*)?(\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/;
const FUNCTION_EXPRESSION = /^(async\s+)?function\b/;
const NAMED_FUNCTION = /^(async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/;

const normalizeCode = (code) => {
  const trimmed = stripCodeFences(String(code ?? "").trim()).trim();
  if (trimmed.length === 0) return "async () => {}";

  // export default: the value after it is the thing to run.
  const exported = trimmed.match(/^export\s+default\s+([\s\S]+)$/);
  if (exported) {
    const inner = exported[1].trim();
    if (ARROW.test(inner) || FUNCTION_EXPRESSION.test(inner)) return inner;
    return normalizeCode(inner);
  }

  // A function on its own: run it, and give back what it returns.
  const named = trimmed.match(NAMED_FUNCTION);
  if (named && !FUNCTION_EXPRESSION.test(trimmed)) {
    return `async () => {\n${trimmed}\nreturn ${named[2]}();\n}`;
  }

  // An arrow function on its own is already the thing to call.
  if (ARROW.test(trimmed)) return trimmed.replace(/;\s*$/, "");

  // The last statement, when it is an expression, is the answer.
  const cuts = topLevelCuts(trimmed);
  for (let index = cuts.length; index >= 0; index -= 1) {
    const at = index === 0 ? 0 : cuts[index - 1] + 1;
    const last = trimmed.slice(at).trim();
    if (last.length === 0) continue;
    if (STATEMENT_KEYWORDS.test(last)) continue;
    if (!compiles(last)) continue;
    return `async () => {\n${trimmed.slice(0, at)}\nreturn (${last})\n}`;
  }

  return `async () => {\n${trimmed}\n}`;
};

// ------------------------------------------------------- the sandbox's own
//
// This script is compiled INSIDE the sandbox realm, so everything it
// defines belongs to that realm. The host functions it needs arrive as
// arguments and stay in the closure: the model can call them, but it
// cannot get a reference to them.
//
// Every tool result crosses the boundary as a JSON string and is parsed
// again on this side, so what the model receives is an object of the
// sandbox's own making. That is what keeps the host's prototype chain out
// of the model's reach.

const BUILD = `(hostToolNamesJson, hostCall, hostCodemode, hostLog, hostTimer) => {
  // The list of tools travels as JSON, not as an array. An array made in
  // the HOST realm cannot be walked from inside here: the two realms have
  // different Symbol.iterator, so the host's array is not iterable here.
  // JSON.parse makes a fresh list that belongs to THIS realm.
  const list = JSON.parse(hostToolNamesJson);

  const tools = {};
  for (const entry of list) {
    const namespace = entry[0];
    const name = entry[1];
    const group = tools[namespace] || (tools[namespace] = {});
    group[name] = async (args) => {
      const raw = await hostCall(namespace, name, JSON.stringify(args ?? {}));
      const text = JSON.parse(raw);
      if (text && text.ok === false) throw new Error(text.text ?? "the tool failed");
      return text && text.text !== undefined ? text.text : "";
    };
  }

  const codemode = {
    search: async (query) => JSON.parse(await hostCodemode.search(String(query ?? ""))),
    describe: async (path) => JSON.parse(await hostCodemode.describe(String(path ?? ""))),
    step: async (name, fn) => {
      const decision = JSON.parse(await hostCodemode.stepDecision(String(name)));
      if (decision && decision.action === "replay") return JSON.parse(decision.value_text ?? "null");
      const value = await fn();
      await hostCodemode.stepRecord(String(name), value);
      return value;
    },
  };

  const console = {
    log: (...parts) => hostLog(parts.map(String).join(" ")),
    info: (...parts) => hostLog(parts.map(String).join(" ")),
    warn: (...parts) => hostLog(parts.map(String).join(" ")),
    error: (...parts) => hostLog(parts.map(String).join(" ")),
    debug: (...parts) => hostLog(parts.map(String).join(" ")),
  };

  // Timers are handed out as numbers, not as the host's own objects.
  const timers = new Map();
  let nextTimer = 1;
  const setTimeout = (fn, ms) => {
    const id = nextTimer++;
    timers.set(id, hostTimer(() => { timers.delete(id); fn(); }, ms));
    return id;
  };
  const clearTimeout = (id) => {
    const handle = timers.get(id);
    if (handle !== undefined) { timers.delete(id); hostTimer.clear(handle); }
  };

  return { tools, codemode, console, setTimeout, clearTimeout };
}`;

const RUNNER = `(fn) => async () => {
  const value = await fn();
  return typeof value === "string" ? value : JSON.stringify(value ?? null);
}`;

// ------------------------------------------------------------- the sandbox

const runCode = async (params) => {
  const logs = [];
  const namespaces = params.spaces ?? [];
  const logsOut = [];

  // The host-side tool implementations. Each one returns a JSON string, so
  // that nothing but text crosses into the sandbox.
  const hostToolNames = [];
  for (const namespace of namespaces) {
    for (const tool of namespace.tools ?? []) {
      hostToolNames.push([namespace.name, tool.name]);
    }
  }
  const hostCall = async (namespace, name, argumentsJson) => {
    const answer = await send("tool/call", {
      seq: nextCallSeq(),
      tool: `${namespace}.${name}`,
      arguments: argumentsJson,
    });
    return JSON.stringify({ ok: answer?.ok !== false, text: answer?.text ?? "" });
  };

  const hostCodemode = {
    search: async (query) => {
      const wanted = query.toLowerCase();
      const found = [];
      for (const namespace of namespaces) {
        for (const tool of namespace.tools ?? []) {
          const haystack = `${namespace.name}.${tool.name} ${tool.description ?? ""}`.toLowerCase();
          if (wanted.length === 0 || haystack.includes(wanted)) {
            found.push({ path: `${namespace.name}.${tool.name}`, description: tool.description ?? "" });
          }
        }
      }
      return JSON.stringify(found);
    },
    describe: async (path) => {
      for (const namespace of namespaces) {
        for (const tool of namespace.tools ?? []) {
          if (`${namespace.name}.${tool.name}` === path) {
            return JSON.stringify({
              path,
              description: tool.description ?? "",
              signature: tool.signature ?? "",
              types: tool.ts ?? "",
            });
          }
        }
      }
      return JSON.stringify({ error: `there is no tool called ${path}` });
    },
    stepDecision: async (name) => {
      const decision = await send("codemode/step", { name });
      return JSON.stringify(decision ?? { action: "run", value_text: "null" });
    },
    stepRecord: async (name, value) => {
      await send("codemode/stepRecord", { name, value: JSON.stringify(value ?? null) });
      return "null";
    },
  };

  const hostLog = (line) => {
    logsOut.push(line);
  };
  const hostTimer = (fn, ms) => setTimeout(fn, ms);
  hostTimer.clear = (handle) => clearTimeout(handle);

  // The context has no prototype of its own: the vm's global forwards
  // property lookups to it, so an ordinary object would hand the model the
  // host's Object.prototype and from there the host's Function.
  const context = vm.createContext(Object.create(null), {
    codeGeneration: { strings: false, wasm: false },
  });

  // The BUILD script is compiled in the sandbox realm, so the arguments it
  // takes are read by the SANDBOX's own Map and Array, not the host's. A
  // host Map is not iterable from inside, so the pairs travel as a plain
  // array and the calls are looked up in a Map the sandbox builds itself.
  // The BUILD script is an arrow function, so it is compiled as an
  // EXPRESSION: a bare script would make its `return` illegal.
  const build = vm.runInContext(`(${BUILD}\n)`, context);
  const built = build(JSON.stringify(hostToolNames), hostCall, hostCodemode, hostLog, hostTimer);
  Object.assign(context, built.tools);
  context.codemode = built.codemode;
  context.console = built.console;
  context.setTimeout = built.setTimeout;
  context.clearTimeout = built.clearTimeout;

  const normalized = normalizeCode(params.code);
  const fn = vm.runInContext(`(${normalized}\n)`, context);
  const run = vm.runInContext(`(${RUNNER}\n)`, context);
  const value = await run(fn)();
  for (const line of logsOut) logs.push(line);
  return { value: typeof value === "string" ? value : JSON.stringify(value ?? null), logs };
};

// Every call the code makes is numbered, in the order it makes them. The
// agent logs the calls under these numbers, so a run that is picked up
// again knows which call is the one that was waiting for a person.
let callSeq = 0;
const nextCallSeq = () => {
  callSeq += 1;
  return callSeq;
};

// ------------------------------------------------------------------ the loop

const onMessage = async (message) => {
  if (message && typeof message === "object" && message.method) {
    if (message.method === "codemode/execute") {
      try {
        answer(message.id, await runCode(message.params ?? {}));
      } catch (error) {
        fault(message.id, String(error?.message ?? error));
      }
    }
    return;
  }
  // Anything else is the answer to a request this sandbox made.
  const pending = waiting.get(message?.id);
  if (!pending) return;
  waiting.delete(message.id);
  if (message.error) pending.reject(new Error(message.error.message ?? "the call failed"));
  else pending.resolve(message.result);
};

readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const trimmed = line.trim();
  if (trimmed.length === 0) return;
  let message = null;
  try {
    message = JSON.parse(trimmed);
  } catch {
    toStderr(`the agent sent something that is not JSON: ${trimmed.slice(0, 200)}`);
    return;
  }
  Promise.resolve(onMessage(message)).catch((error) => toStderr(String(error?.message ?? error)));
});
