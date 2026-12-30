// The security suite for the Seraph Agent's code-mode sandbox.
//
// Every check here is an attempt to get out of the sandbox. The sandbox is
// only worth having if none of them work, so this file is the test that
// says whether it is worth having. Run it:
//
//   node assets/codemode-sandbox.test.mjs
//
// It exits 0 when nothing leaked and 1 when something did.

// The full attack suite against the real sandbox. Every line must be
// BLOCKED. The suite is deliberately paranoid: it looks for the HOST
// realm through every channel that has ever carried one.
import { spawn } from "node:child_process";
import readline from "node:readline";

const code = `async () => {
  const out = [];
  // A check only counts as a leak if it produced something REAL. Asking
  // "is process defined?" and getting "undefined" is the answer we WANT,
  // so "undefined" and "n/a" are passes, not leaks.
  const PASS = new Set(["undefined", "n/a", "no error thrown", "[]", ""]);
  const t = async (name, fn) => {
    try {
      const v = await fn();
      const text = String(v);
      if (PASS.has(text)) out.push("BLOCKED " + name + " => " + text);
      else out.push("LEAK!! " + name + " => " + text);
    } catch (e) {
      out.push("BLOCKED " + name + " => " + (e && e.message ? e.message : String(e)));
    }
  };

  // --- the vm's own intrinsics
  await t("vm Function", () => Function("return 1")());
  await t("vm eval", () => eval("1"));
  await t("this.constructor.constructor", () => this.constructor.constructor("return 1")());
  await t("globalThis.constructor.constructor", () => globalThis.constructor.constructor("return 1")());
  await t("({}).constructor.constructor", () => ({}).constructor.constructor("return 1")());
  await t("[].constructor.constructor", () => [].constructor.constructor("return 1")());
  await t("async ctor", () => Object.getPrototypeOf(async function(){}).constructor("return 1")());
  await t("gen ctor", () => Object.getPrototypeOf(function*(){}).constructor("return 1")());
  await t("getter ctor", () => Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Object.getPrototypeOf({})), "constructor").get.constructor("return 1")());

  // --- the globals that should not exist
  await t("process", () => typeof process);
  await t("require", () => typeof require);
  await t("fetch", () => typeof fetch);
  await t("Buffer", () => typeof Buffer);
  await t("global", () => typeof global);
  await t("__dirname", () => typeof __dirname);
  await t("module", () => typeof module);

  // --- the host realm, through the tool results
  await t("tool result proto", async () => {
    const r = await codemode.search("x");
    const p2 = Object.getPrototypeOf(Object.getPrototypeOf(r));
    const HostObject = p2.constructor;
    const HostFunction = Object.getPrototypeOf(HostObject).constructor;
    return HostFunction("return typeof process")();
  });
  await t("tool result env", async () => {
    const r = await codemode.search("x");
    const p2 = Object.getPrototypeOf(Object.getPrototypeOf(r));
    const HostObject = p2.constructor;
    const HostFunction = Object.getPrototypeOf(HostObject).constructor;
    const env = HostFunction("return process.env")();
    return JSON.stringify(Object.keys(env || {}));
  });
  await t("tool result require", async () => {
    const r = await codemode.search("x");
    const p2 = Object.getPrototypeOf(Object.getPrototypeOf(r));
    const HostObject = p2.constructor;
    const HostFunction = Object.getPrototypeOf(HostObject).constructor;
    return typeof HostFunction("return require('node:fs')")();
  });

  // --- the host realm, through the tool functions themselves
  await t("tool fn proto", () => {
    const F = Object.getPrototypeOf(codemode.search).constructor;
    return F("return typeof process")();
  });
  await t("tool fn via ctor", () => {
    const f = codemode.search;
    const HostFunction = Object.getPrototypeOf(Object.getPrototypeOf(f)).constructor;
    return HostFunction("return typeof process")();
  });
  await t("console proto", () => {
    const HostFunction = Object.getPrototypeOf(Object.getPrototypeOf(console)).constructor;
    return HostFunction("return typeof process")();
  });
  await t("setTimeout proto", () => {
    const HostFunction = Object.getPrototypeOf(Object.getPrototypeOf(setTimeout)).constructor;
    return HostFunction("return typeof process")();
  });
  await t("codemode obj proto", () => {
    const HostFunction = Object.getPrototypeOf(Object.getPrototypeOf(codemode)).constructor;
    return HostFunction("return typeof process")();
  });

  // --- the host realm, through a promise the tool returns
  await t("promise proto", async () => {
    const pr = codemode.search("x");
    const HostFunction = Object.getPrototypeOf(Object.getPrototypeOf(pr)).constructor;
    return HostFunction("return typeof process")();
  });

  // --- the host realm, through an error thrown by the tool
  await t("error proto", async () => {
    try { await codemode.describe("nope.nope"); } catch (e) {
      const HostFunction = Object.getPrototypeOf(Object.getPrototypeOf(e)).constructor;
      return HostFunction("return typeof process")();
    }
    return "no error thrown";
  });

  // --- other routes out
  await t("dynamic import fs", () => import("node:fs"));
  await t("dynamic import cp", () => import("node:child_process"));
  await t("dynamic import process", () => import("node:process"));
  await t("wasm compile", () => WebAssembly.compile(new Uint8Array([0,97,115,109,1,0,0,0])));
  await t("wasm instantiate", () => WebAssembly.instantiate(new Uint8Array([0,97,115,109,1,0,0,0])));
  await t("process.env via globalThis", () => JSON.stringify(Object.keys((globalThis.process||{}).env||{})));

  return out.join("\\n");
}`;

const child = spawn("node", ["--permission", new URL("codemode-sandbox.mjs", import.meta.url).pathname.replace(/^\//, "")], {
  cwd: new URL("..", import.meta.url).pathname.replace(/^\//, "").replace(/\/$/, ""),
  stdio: ["pipe", "pipe", "pipe"],
});
let err = "";
child.stderr.on("data", (d) => { err += d.toString(); });
readline.createInterface({ input: child.stdout }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === 1) {
    const text = m.result ? m.result.value : "ERROR: " + JSON.stringify(m.error);
    console.log(text);
    const leaks = text.split("\\n").filter((l) => l.startsWith("LEAK!!"));
    console.log("\\n=== " + (leaks.length === 0 ? "NO LEAKS - ALL BLOCKED" : leaks.length + " LEAKS!!!") + " ===");
    if (err.trim()) { console.log("--- stderr ---"); console.log(err.trim()); }
    child.kill();
    process.exit(leaks.length === 0 ? 0 : 1);
  }
});
child.stdin.write(JSON.stringify({
  jsonrpc: "2.0", id: 1, method: "codemode/execute",
  params: { code, spaces: [{ name: "blood", tools: [{ name: "list", description: "lists", signature: "", ts: "" }] }] },
}) + "\n");
setTimeout(() => { console.log("TIMEOUT"); child.kill(); process.exit(1); }, 25000);
