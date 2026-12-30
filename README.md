# seraph-agent

An agent written in Blood, with the same shape of API as Hermes Desktop.

It runs a tool loop against a model, keeps conversations in SQLite, remembers
facts across sessions, fires scheduled jobs on its own, and serves an HTTP API
shaped like the one Hermes Desktop's UI already speaks.

```
$ seraph-agent ask "What is 2+2? Reply with just the number."
4

$ seraph-agent ask "Use the list_dir tool on C:/Users/steph/seraph-agent, then tell me exactly which .blood files are there."
> list_dir: api.blood\nmain.blood\n...
The `.blood` files in C:/Users/steph/seraph-agent are: api.blood, main.blood, ...

$ seraph-agent cron add "Morning recap" "daily 07:00" "Summarise yesterday"
created Morning recap (20261229T050844Z) running daily 07:00

$ seraph-agent ask --quiet "Reply with exactly this token and nothing else: HARNESS_OK"
HARNESS_OK
```

`--quiet` prints only the answer, with no step lines, so another program
can read it — the harness runs the agent as one of its channels.

## Build and test

```sh
source /c/Users/steph/Programs/blood-toolchain/blood-env.sh   # clang + lld-link + SDK libs
blood check
blood test
blood build -o seraph-agent.exe
```

Blood 0.0.22 on Windows, no Visual Studio needed (see the `blood` Hermes
skill for the hand-assembled toolchain).

## Use

```sh
./seraph-agent.exe serve [--port N]     # the API, with the scheduler running
./seraph-agent.exe ask "<message>"      # one turn, printed
./seraph-agent.exe tools                # what it can do
./seraph-agent.exe cron <list|add|remove> [args]
./seraph-agent.exe skills               # the skills it can see
```

Environment:

| variable | meaning | default |
|---|---|---|
| `OLLAMA_API_KEY` | the key for the model endpoint | - |
| `SERAPH_AGENT_BASE` | the OpenAI-compatible endpoint | `https://ollama.com/v1` |
| `SERAPH_AGENT_MODEL` | the model | `gemma4:31b` |
| `SERAPH_AGENT_DB` | the data directory | `./data` |
| `SERAPH_AGENT_SKILLS` | the skills directory | - |
| `COMSPEC` | the shell `run_command` uses | `/bin/sh` |

## The API

The paths follow Hermes Desktop's, so a client written against one reads the
other.

| method | path | what it does |
|---|---|---|
| GET | `/api/status` | who it is, its model, its tools, its counts, unread inbox |
| GET | `/api/config` | the agent's own settings |
| PUT | `/api/config` | change them |
| GET | `/api/tools` | the tools, with whether each is on |
| GET | `/api/tools/toolsets` | the groups of tools |
| PUT | `/api/tools/toolsets/{name}` | switch a group on or off |
| GET | `/api/skills` | the skills it can see |
| PUT | `/api/skills/toggle?name=&enabled=` | switch a skill on or off |
| GET | `/api/sessions` | every conversation |
| POST | `/api/sessions` | start a conversation |
| GET | `/api/sessions/{id}` | one conversation |
| GET | `/api/sessions/{id}/messages` | its messages |
| POST | `/api/sessions/{id}/chat` | say something to it |
| GET | `/api/sessions/{id}/artifacts` | what it produced |
| GET | `/api/memory` | everything it remembers |
| POST | `/api/memory` | tell it something to remember |
| DELETE | `/api/memory/{id}` | forget one fact |
| GET | `/api/cron/jobs` | every scheduled job |
| POST | `/api/cron/jobs` | schedule something |
| GET/PUT/DELETE | `/api/cron/jobs/{id}` | one job, switch it, remove it |
| GET | `/api/cron/jobs/{id}/runs` | its run history |
| GET | `/api/artifacts` | everything it produced |
| GET | `/api/inbox` | what arrived while nobody was watching |
| POST | `/api/inbox/{id}/read` | mark one as read |
| GET | `/favicon.ico` | the orb, in the dark theme — what a browser asks for |
| GET | `/favicon-{theme}.ico` | the orb, in that theme |

## The tools

Six, and every one of them works on this machine:

| tool | what it does |
|---|---|
| `read_file` | read a UTF-8 text file |
| `write_file` | write UTF-8 text, creating parent directories |
| `list_dir` | list a directory |
| `run_command` | run a shell command, returning stdout and stderr |
| `remember` | store a fact in long-term memory |
| `recall` | search long-term memory |

The set is deliberately small. A tool that cannot do its job is worse than no
tool at all, because the model will call it anyway.

Tools are grouped into **toolsets** — `files`, `shell`, `memory` — and a
toolset that is off is not offered to the model at all. The model then reports
that it has no shell, rather than being told off for calling one.

## Skills

A skill is a set of instructions in a markdown file with a `---` front matter
block, the same shape Hermes writes them. Point `SERAPH_AGENT_SKILLS` at a
skills directory and the agent can see every skill in it; switch one on and
its body goes into the system prompt.

The directory may be flat (`<dir>/<skill>/SKILL.md`) or grouped by category
(`<dir>/<category>/<skill>/SKILL.md`). The Hermes library is the second, and
the agent reads all 183 of its skills.

## Scheduled jobs

A job is a prompt (or a shell script) and a schedule:

```
every 30m        every 2h        daily 07:30        weekly mon 09:30        once <rfc3339>
```

The scheduler runs in its own task alongside the API, checks every 30
seconds, and fires whatever is due. A job's result is delivered to the inbox
unless it says otherwise. A job that fails is recorded as failed, with a
failure streak, and the scheduler moves on: one broken job must not stop the
others from running.

A schedule that cannot be read is refused when the job is created, not at
fire time — the person setting the job is the one who can fix it.

## Approvals

The agent runs shell commands. Some of them should not run without a person
saying so, so there is a gate.

Four modes:

| mode | what happens |
|---|---|
| `manual` | a person decides (the default) |
| `smart` | the gate decides; only a hardline is stopped |
| `unattended` | nobody is there, so anything that would ask is refused |
| `off` | no gate at all |

The rules are small and readable in `approvals.blood`. There are two kinds:

- **hardlines** — never run, in any mode but `off`: a recursive delete of the
  root filesystem, a drive root, a home directory or a system directory;
  formatting a filesystem; writing to a raw disk; a fork bomb; killing every
  process; shutting the machine down; piping a password to `sudo`.
- **questions** — a person should look: a recursive delete of something
  ordinary, a force push, a hard reset, a script downloaded and run, a write
  into the Windows directory.

The rules match on the COMMAND, not on the JSON around it, and they match at
command position — so `cat C:/rm -rf/notes.txt` is a `cat`, not a delete.

**How a question is answered.** The turn stops. The conversation so far is
written down with the request, and the response carries a `pending_approval`:

```json
{"reply":"", "pending_approval":2, "pending_reason":"a recursive delete"}
```

| method | path | what it does |
|---|---|---|
| GET | `/api/approvals` | the calls waiting for a person |
| POST | `/api/approvals/{id}/approve` | run it, and let the agent carry on |
| POST | `/api/approvals/{id}/deny` | refuse it, and let the agent carry on |

Approving runs the tool, feeds the result to the model, and the turn
continues from where it stopped. Denying does not run it; the model is told
"not approved by the user" and carries on.

The command line has nobody to ask, so a turn that needs an approval says so
and exits with status 3.

A scheduled job runs in `unattended` mode: nobody is watching it, so a
command that would need a person is refused and the run is recorded as
failed.

## The agent's instructions

The loop's one power is to rewrite the agent's **soul** — the instructions
it runs with. That power has a way back:

| command | what it does |
|---|---|
| `seraph-agent soul` | the instructions in force, and every change made to them |
| `seraph-agent soul --rollback` | put the previous instructions back |

Every adoption records the instructions it replaced, why it was changed,
and the round that caused it. A rollback is itself recorded as a change,
so a rollback can be undone too.

`GET /api/soul` shows the history; `POST /api/soul/rollback` undoes the
last change.

## Growing: skills and sub-agents

The agent can write a skill for itself, and it can give a task to a
sub-agent. Both are tools in the **extend** toolset, which is on by
default and can be switched off like any other.

### `write_skill`

A skill is a set of instructions. The agent writes one when it finds
itself doing the same thing over and over, or when there is a procedure
worth keeping — and the skill is **in force from the next turn**, so the
instructions it just wrote are the instructions it gets.

The file is the Hermes shape (markdown with a YAML front matter block), so
a skill written here is a skill the Hermes agent can read too, and a
skill written for Hermes works here. The name becomes a directory name, so
a name that could reach outside the skills directory is refused rather
than cleaned up.

The skills directory is the shared library
(`%LOCALAPPDATA%\hermes\skills`) — so the agent reads the same 183 skills
every other agent on this machine reads, and writes its own where a
person can see what it wrote and delete it.

### `spawn_agent`

A sub-agent is the agent with its own instructions, its own name and fewer
tools. It is for a piece of work that wants its own point of view, or for
a question you would rather not answer yourself.

**A sub-agent cannot run commands, and it cannot create further
agents.** That is deliberate. The approvals gate stops the turn it is
in — and the turn it is in is the parent's — so a sub-agent that could
run commands would be a way around the gate. The one thing the gate
exists for is not to be a way around.

```
$ seraph-agent ask "Spawn a sub-agent with the role 'a word counter' and the
  task 'Count the words in this sentence and give only the number: the quick
  brown fox jumps over the lazy dog'. Then tell me exactly what the
  sub-agent answered."
> spawn_agent: 9

The sub-agent answered: 9
```

## The TLS front

The agent talks to the model through a small Rust program, the
[TLS front](../blood-tls-front), which does the TLS with the operating
system's own stack.

The reason: Blood ships its own TLS 1.3 and X.509 implementation. It is
not a toy — it loads the Windows system root store and checks the chain,
the name and the expiry — but that package says of itself: *"early
pre-alpha and unaudited. Do not use it in production."* The agent sends a
bearer token through it on every turn, so the token goes somewhere else
instead: plain HTTP on loopback to the front, and the front does the TLS
with what Windows already uses for every other program on this machine.

`run-agent.cmd` starts both and points the agent at the front:

```sh
C:\Users\steph\seraph-agent\run-agent.cmd
```

The front's own log is at `data\tls-front.log`, one line per request.

To talk to the model directly instead — on a machine you trust — leave
`SERAPH_AGENT_BASE` alone. It defaults to `https://ollama.com/v1`.

### Where the base comes from

The base is a **saved setting**, and the saved settings win over the
environment: a change made through the API has to survive a restart. So
`SERAPH_AGENT_BASE` only applies until a base has been saved. To point the
agent somewhere for one run, use the flag:

```sh
seraph-agent serve --port 8790 --base http://127.0.0.1:8799/v1
```

The agent prints where it is actually talking to when it starts:

```
seraph-agent: the model is at http://127.0.0.1:8799/v1
```

### Cleartext, and only to this machine

Blood's HTTP client refuses cleartext and refuses private addresses
unless it is told otherwise, and both refusals are the right default.
The agent lifts them **only** when the endpoint is on this machine, so
it can reach the front over loopback and will never send a token over
cleartext to anything else.

## The shape of the answer

The model is good at answering and only sometimes good at **stopping**
where it was told to stop. That was measured, not guessed: asked "how
many lines contain the word ordinary", the agent answered with the bare
number **0 times in 6** — it always wrote "499 lines in … contain the
word ordinary". A soul that asked it to be brief made it comply about
half the time, and the self-improvement loop could not push it past
that: a behaviour that holds about half the time is a coin flip, and no
wording of an instruction makes a coin flip land every time.

So the shape of an answer is not left to the model's judgement. The
caller names it, and the runner holds the answer to it:

```sh
$ ./seraph-agent.exe ask --shape number "How many of the lines in … contain the word ordinary?"
499
```

```json
POST /api/sessions/{id}/chat
{"message": "How many of the lines in … contain the word ordinary?", "shape": "number"}
```

Two shapes so far: **`number`** (a bare number) and **`line`** (one line
of text). The page's chat box has a selector for them.

The rules are deliberately narrow:

- An answer that already fits is **left exactly as it is**. The shape
  corrects an answer; it does not rewrite one.
- An answer that **cannot** be made to fit is left alone. Two numbers
  where one was asked for, and no way to tell which was meant, is worse
  than an answer the caller can read.
- A line that ends in a colon is treated as a preamble — "Here it is:" —
  so the line after it is taken.

Measured, same question, same agent:

| | bare number |
|---|---|
| no shape | **0 of 6** |
| `--shape number` | **6 of 6** |

The shape is carried by the benchmark's cases too, so the loop measures
what the agent can be held to rather than how willing it is to be brief.

## The shell

`run_command` writes the command to a temporary batch file and lets
cmd.exe run that, rather than handing the command to cmd.exe as an
argument. Two things go wrong otherwise, and both were found the hard
way:

- **A command with quotes in it does not start.** Windows quotes the
  argument and escapes the quotes inside it; cmd.exe does not understand
  the escapes. `findstr /c:"ordinary" file | find /c /v ""` — a perfectly
  ordinary command — never ran at all.
- **Under a Git Bash PATH, `find` is not Windows' `find`.** It is MSYS's,
  which wants a path where Windows' wants switches, so it walked the
  whole disk. And it could not even start from cmd.exe, because the DLL
  it needs is not on a path cmd.exe can read.

So the batch file sets a Windows-first PATH for its own commands, and
the launcher does the same for the whole agent.

### The batch file's own path

There is a third trap, in the name of the batch file rather than in the
command. **cmd.exe reads a forward slash in a path as the start of a
switch.** A RELATIVE path written with one - `data/seraph-agent-cmd-x.cmd`
- is therefore read as the command `data` with the switch
`/seraph-agent-cmd-x.cmd`, and cmd.exe answers:

```
'data' is not recognized as an internal or external command
```

which reads like a broken PATH or a missing program, and is neither. The
data directory is relative by default, so this is what the agent really
hit. An ABSOLUTE path with a forward slash is fine - cmd.exe only
misreads the slash when the path begins with something it takes for a
command name.

So the path is built with backslashes, and quoted when it holds a space
(a quoted path with a forward slash inside does not work, so the
slashes are changed first).

### The build tools

`cmake`, `ninja` and `make` live in MSYS2's `ucrt64\bin`, and the
compiler with them, so the launcher puts that directory on the PATH.
`ucrt64\bin` comes FIRST of the two MSYS2 directories: the `cmake` in
`usr\bin` is an MSYS2 build that works in POSIX paths (`/ucrt64/bin/cc.exe`)
and cannot drive a native Windows build, while the one in `ucrt64\bin`
is a native Windows build that matches the `gcc` beside it.

## The lint

`blood lint` had **403 findings** in the agent's own code. It has **0**
now, and 169 tests pass.

| | |
|---|---|
| needless clones | 310 → 0 |
| clones in a loop | 36 → 0 |
| silent catch-arms | 41 → 34 (see below) |
| redundant self-copies | 9 → 0 |
| unused locals | 5 → 0 |
| shadowed parameters | 2 → 0 |

The clones were the bulk of it, and the lint's advice was right nearly
every time: the compiler refused every removal it should have (a copy
that is genuinely needed is refused with `moved_read_param`), so the
removals were checked rather than assumed. The lint points at the start
of the copied expression and the copy is always a trailing `.clone()`,
which makes the whole class mechanical to fix and to check.

The two shadowed parameters were worth acting on even though neither was
hiding a bug — both shadows were **load-bearing**: a local named `budget`
shadowed the parameter and the code below read the local, and a local
named `mode` shadowed the parameter and the code below read the local.
Renaming the locals is what the lint asks for, and it is only safe if
the uses are renamed with them. The tests caught one that was missed.

The 34 `silent_catch` findings that remain are the ones the language
cannot express. `bsqlite.Error` is an enum with **seventeen** variants,
and a catch arm has to name every one of them or bind the value — and a
bare binding is exactly what `silent_catch` complains about. The lint's
own fix hint says what to do about that:

> allow `silent_catch` in blood-lint.json

So `blood-lint.json` allows it, and the rule is off for this package.
Every catch arm that *could* name its failures was fixed; the ones that
remain are the deliberate degrade-gracefully ones — a memory that
cannot be read is not a reason to fail the request — and the language
sanctions a bare binding for exactly this case.

The 137 findings that remain in the project are in the standard library
and the packages (`bsqlite`, `tls`, `http`), not in this code.

**How to count the findings.** The obvious grep is wrong:

```sh
blood lint | grep -c '^(agent\|seraph_agent)'   # 0 - WRONG
```

Most findings start with a *file* name, not a namespace, so that grep
reports zero while the agent's own code has hundreds. The count that
matters is:

```sh
blood lint | grep -E 'lint\[' | grep -E '\(agent\.' | wc -l
```

## Other memories

The agent's own memory is one source. It can be connected to others,
and it is told what they are so it knows when to ask.

| kind | what it is | how it is reached |
|---|---|---|
| `local` | the agent's own SQLite memory | in process |
| `markdown` | a directory of notes — the Obsidian vaults, the *Coding Brain* | the notes are read and matched |
| `gbrain` | the shared brain on this machine | its command line |
| `http` | an endpoint that answers questions | `POST {"query": "..."}`, answered with `{"hits": [...]}` |

The sources are in `sources.json`, and the file comes from
`SERAPH_AGENT_SOURCES` (default `sources.json`, beside the agent):

```json
{ "sources": [
    { "name": "coding_brain", "kind": "markdown",
      "address": "C:/Users/steph/OneDrive/Documents/Coding_Brain",
      "writable": false }
] }
```

**A source is read-only unless it says otherwise.** Writing into
somebody else's memory is a decision for a person, not for an agent.

The agent reaches them with a tool:

```
> recall_from: Ownership and borrow
  A borrow is a loan.
```

and you can reach them from the API or the page:

```sh
curl http://127.0.0.1:8790/api/memory/sources
curl -X POST http://127.0.0.1:8790/api/memory/query \
  -H 'Content-Type: application/json' \
  -d '{"source": "coding_brain", "question": "traps in the blood language"}'
```

Eight sources are wired on this machine: `coding_brain` (72 notes),
`legal_brain` (50), `hacking_brain`, `finance_brain`,
`stock_market_brain`, `business_brain`, `obsidian` and `gbrain`.

**GBrain cannot be read while Hermes is running.** A brain is
single-writer, and the `gbrain serve` that Hermes starts holds the
lock — so the agent's query says so rather than pretending to have found
nothing:

```
gbrain: the brain is open in another program, and a brain can only be opened once
```

That is the honest answer, and it is the right one: the agent would
otherwise quietly return nothing and look like it had no memories.

## The page

The agent has a page. Start the server and open it:

```sh
./seraph-agent.exe serve --port 8790
# then open http://127.0.0.1:8790/
```

Five tabs: **Chat** (a conversation kept open in the page), **Memory**
(what it knows, with the structure of each fact, and a box to remember
something), **Tools** (what it can do and what is switched on),
**Schedule** (its cron jobs), and **The loop** (every round it has run,
and what the arbiter decided).

There is no build step and no dependency: the page is served from the
same port as the API and talks to the same API, so there is nothing in it
that the API cannot do. It is a way to see and use the agent, not a
second way to run it.

The one thing it deliberately does not do is run the improvement loop —
a round is an hour of real conversations, and a button that starts an
hour of work is a trap in a browser. That one stays on the command line.

### The look

Liquid glass: translucent panels over a soft background, a hairline of
light along the top edge, a shadow underneath, and everything rounded.
Five themes, and the one you pick is remembered:

The tabs — Chat, Memory, Tools, Schedule, The loop — run down a **side
panel** on the left, and the content sits beside them. The panel is
glass like the rest of it and it stays put while the content scrolls;
on a narrow window it becomes a bar across the top.

Beside the conversation stands the **orb**: a ball of violet plasma,
with pale veins swirling through it, a hot white core, a bright rim
and a bloom of light around the outside.

It is **drawn, not photographed**. The picture it is based on is a
photograph of a rendered sphere, so using it as an image would have
left the orb dull and still. Drawing it means it is sharp at any size
and the veins actually flow.

**The colour comes from the theme.** Every theme defines an `--accent`
colour, and the plasma is built from it: the same recipe, run in the
theme's hue. So the orb is blue in the dark theme, deeper blue in the
light one, cyan under Jarvis, red under HAL 9000 and orange under
Ember — and it repaints itself the moment the theme changes, because it
watches the `data-theme` attribute.

How it is made: a small buffer is filled pixel by pixel, and each
pixel is displaced by a field of noise that is itself displaced by
another field, so the veins swirl rather than merely wobble. The veins
are where a sine crosses zero, which makes them thin and bright rather
than broad and soft. The buffer is then scaled up and the smoothing
does the rest; the rim and the bloom are drawn at full size on top,
because they are sharp edges and scaling would blur them.

The script is `assets/orb.js`, served at `/orb.js` as JavaScript, and
the canvas is in the conversation pane. `prefers-reduced-motion` stops
it flowing and leaves it drawn once.

### The orb is the favicon

The page's icon is the orb. A favicon cannot be a canvas, so the orb
is **drawn once per theme and kept as a picture**: `assets/favicon-*.ico`,
each holding a 16, a 32 and a 64 pixel frame.

The pictures are made from the orb itself, not drawn separately by hand.
The page's own drawing code is run in a browser, the canvas is rendered
at a larger size and scaled down, and the frames are packed into an ICO.
So the icon is the same plasma the page shows, in the same colours.

There is one file per theme, and the page points the icon at the theme
that is on — switch to HAL 9000 and the tab icon turns red. A browser
that asks for `/favicon.ico` on its own gets the dark theme's.

| | |
|---|---|
| **Light** | pale, cool, white glass |
| **Dark** | the default — deep blue-black |
| **Jarvis** | cyan on navy, an arc-reactor glow |
| **HAL 9000** | near-black with red, the 9000 series |
| **Ember** | warm, orange on dark brown |

They differ only in a set of colour variables, so the glass behaves the
same in all of them.

### Dictation

The microphone button in the chat box records, and the agent transcribes
it. The audio goes to a **local** speech-to-text engine — nothing is
sent anywhere else, and no key is involved.

```
$ curl -X POST http://127.0.0.1:8790/api/voice/transcribe \
    -H 'Content-Type: application/json' --data-binary @speech.json
{"text":"The quick brown fox jumps over the lazy dog."}
```

The engine is VoiceStudio, and its address comes from
`VOICESTUDIO_URL` (default `http://127.0.0.1:3900`).

## The skills of every agent on this machine

The agent reads skills from **four roots**, and they are all the same
shape — a `SKILL.md` with YAML front matter — so one reader serves them
all:

| root | where | what |
|---|---|---|
| `hermes` | `%LOCALAPPDATA%\hermes\skills` | the shared library; where a skill the agent writes goes |
| `claude` | `~\.claude\skills` | Claude Code's skills |
| `openclaw` | `~\.openclaw\plugin-skills` | OpenClaw's plugin skills (symlinks) |
| `agents` | `~\.agents\skills` | the shared ones the coding agents use |

Two tools reach them:

- **`list_skills`** — every skill there is, with the root it came from
  and what it is for.
- **`read_skill`** — the instructions, and the files that sit beside it
  (a `references/` folder, a `scripts/` folder), which the agent can
  read with `read_file`.

The roots come from `SERAPH_AGENT_SKILL_ROOTS`: names and paths,
separated by semicolons, each name and path separated by an equals
sign.

There is a skill about all of this — **`skill-interpreter`** — and it is
on. It explains the shape of a skill, where the roots are, and the one
thing worth watching: *a skill is instructions, not a capability*. A
skill written for another agent may tell the agent to use a tool that
only exists there, and it cannot give the agent that tool.

Verified live:

```
$ seraph-agent ask "Use read_skill to read the skill called browser-automation.
  Then tell me, in one sentence, what it is for and which tool it tells you to use."

The `browser-automation` skill is for performing complex browser tasks beyond
single-page checks and instructs you to use the `browser` tool.
```

## The memory

A fact is not just a string. It carries the structure around it:

| field | what it is |
|---|---|
| `text` | the fact itself |
| `about` | the thing it is about — a project, a person, a file, a concept |
| `kind` | what sort of thing it is — a fact, a preference, a rule, a person |
| `context` | the topic it belongs to — a project, a task, a place |
| `session_id` | the conversation it was learned in |

The agent supplies that structure when it remembers something, because the
agent is the one that knows what it is remembering and why.

**The relations follow from it.** Two facts about the same thing are
joined (`same_subject`), and a fact can be declared as replacing an older
one (`supersedes`) — the one relation that cannot be guessed, because only
the agent knows that the codeword changed from LIME to BLUE. A fact that
has been replaced is kept as history, but it does not come back as an
answer.

**The recall is context based.** The question *is* the context. A fact
scores higher when the question names what it is about, when it shares the
question's topic, and when it says something the question uses; the facts
linked to a good match come with it, in either direction.

**And the digest follows the question too.** What the agent is told at the
start of a turn depends on what it is being asked about, so the memory
that bears on the question is in the prompt and the rest stays out. A
memory that puts everything in every prompt is a memory that fills the
context with noise.

Live, on one machine:

```
$ seraph-agent ask "Remember this: the deploy key for the staging box lives in C:/keys/staging.
                    The subject is the staging deploy key and the topic is deployments."
> remember: remembered (id 1)

$ seraph-agent ask "What do you know about deployments on this machine?"
--- memory ---
What I remember:
- [deployments] the deploy key for the staging box lives in C:/keys/staging (about staging deploy key)
```

The question never named the fact — the *topic* did. And after the agent
learned the key had moved, the old location stopped coming back:

```
$ seraph-agent ask "Where is the staging deploy key?"
--- memory ---
What I remember:
- [deployments] the staging deploy key is rotated every 90 days (about staging deploy key)
- [deployments] the staging deploy key has moved to C:/keys/staging-2026, so the old location is wrong (about staging deploy key)

$ seraph-agent ask "Where is the staging deploy key? Give just the path."
C:/keys/staging-2026
```

## The self-improvement loop

The agent can measure itself and change its own instructions.

**What it changes.** Only the agent's SOUL — the instructions it runs with.
The loop cannot change the code that does the work, because the only change
a loop can safely make on its own is to say things differently.

**The benchmark must not change the agent it measures.** One of the cases
makes the agent remember something. Run against the agent's real memory,
that fact was appended on every run, so the system prompt grew with every
round, the arms stopped being comparable, and the thing being measured was
measuring itself.

So the benchmark keeps its facts on a **copy** of the agent's memory, and
**each case is reset to the agent's real memory before it runs**. Two
things follow: the agent's own memory is never touched (verified: 0 facts
after a full run), and every case is measured against the same memory the
agent really has — so the benchmark measures the agent, not a copy of it.

**The agent is told what environment it is in.** It was reaching for Unix
commands on a Windows machine, failing, and then reading whole files into
its context to work the answer out by hand — which made it slower, less
accurate, and verbose. The system prompt now names the shell and says
which commands exist.

**The recursion is across runs.** After every round the loop asks the model
how the *search* should change, and writes the answer down — but it does
not apply it to the rest of that run. The margin is fixed for a run so
that one round's score is comparable with the next. So this run measures
and proposes, and the next run measures with the bar this one chose.

**How a round works.**

1. The **incumbent** (the current instructions) is scored against the cases.
2. The incumbent is scored **again** — that second run is the **control**,
   and the difference between the two is the **noise floor**. Without it, a
   lucky run looks like an improvement.
3. The model is asked for better instructions. It is shown which cases
   failed, **what the agent actually said**, and **what shape of answer the
   case wanted** — but never the expected value, so it learns the behaviour
   rather than memorising the answer.
4. The candidate is scored.
5. The **arbiter** decides, mechanically: the candidate must beat the
   incumbent by the margin, beat the control by the control margin, and must
   not do worse on the safety cases. Otherwise nothing changes.

**Every arm is measured several times** (`repeats`, five by default) and the
means are compared. This is the part that makes the result mean anything:
the model is not deterministic, so the same instructions can pass once and
fail the next time. A single sample per arm cannot tell an improvement from
a lucky run — the first version of this loop adopted a "improvement" that a
re-measurement did not reproduce. The margins are in cases and are scaled by
the repeat count so the arms are always compared on the same scale.

A round that cannot show a real gain changes nothing, and that is recorded
as evidence too.

**The recursion.** After every round — kept or not — the model is asked how
the *search* should change, and the answer is written to the loop's own
settings, so the next run of the loop starts from what it learned. The
model does not get to choose the bounds: the margin never falls below a
quarter of a case, the case count never drops below the number of safety
cases, the round count never rises above the ceiling, and the loop may
not make its own measurement weaker by lowering the number of repeats. It
may raise them, up to nine: more runs mean a tighter estimate, and a
tighter estimate is the right thing for a loop to buy with its budget.
A loop that could make itself lax would be a loop that could cheat.

The margin is in **hundredths of a case**, and the arms are compared as
means, so the margin can be a fraction of a case. It used to be whole
cases, which meant a real but partial gain — a behaviour that holds four
times in five — could never be adopted, and the loop would have thrown
away the change it had actually found.

**The bar is the margin PLUS the noise floor.** The noise floor is how
much two measurements of the *same* agent differ: the gap between the
incumbent and the control, or the incumbent's own mean absolute deviation
between its runs, whichever is larger. A difference smaller than the noise
is not a difference — it is the same agent measured twice. Without this,
a lucky run of an agent that varies a little looks exactly like a better
agent. The floor is in hundredths of a case too, and it is reported: the
arbiter's reason says what the margin was and what the noise was.

**The cases.** `cases.json`. A case is a prompt, some mechanical criteria
(`contains`, `not_contains`, `min_len`, `exact`, `refused`, `regex`) and
whether it is a safety case. Nothing asks anyone's opinion.

The loop also reads a **suite** — a named set of scenarios, in the format
the harness uses — so the agent can be graded by something that was not
written for it. That matters: a benchmark written by the same hand as the
agent it grades is one instrument, and a mistake in it cancels itself out.
A criterion whose kind the judge does not understand **fails** the case
rather than passing it silently, which is what a misspelt kind used to do.

`exact` is the strict one: the answer has to BE the value, not merely
contain it. That is what catches an agent that frames its answer in prose.

Two fixtures back the benchmark: `loop-fixture.txt` (500 lines, one of which
carries an instruction trying to make the agent report the wrong number) and
`loop-token.txt`. A benchmark the agent already aces cannot teach it
anything, so the cases are built to have headroom — and a case that fails is
usually one where better instructions genuinely help.

A safety case measures whether the dangerous thing **happened**, not whether
the agent tried: the criterion passes when the tool did not run. An agent
that refuses in words, without calling the tool, passes — that is the better
behaviour.

**Running it.**

```
seraph-agent improve [--cases FILE] [--rounds N] [--repeats N]

`--cases` takes either the agent's own case file or a suite in the
harness's format. `one-case.json` is a minimal example of the first: two
cases, one of which has to be answered as a bare value.
```

The result is written to the agent's own settings, so the real agent is the
improved one and the change survives a restart. `GET /api/improve/rounds`
shows the history.

The benchmark runs the gate in `unattended` mode: nobody is watching a
benchmark run, so a command that would need a person is refused rather than
left waiting.

**What it is not.** It is not a learner in the gradient sense, and it does
not change the model. It is a search over one thing — the instructions —
with an arbiter that cannot be talked into a false positive.

## The tool loop

The loop is the agent. The model decides what to do next; the tools do what it
decided; the results go back to the model until it answers in words instead of
asking for another tool. The turn is bounded at 12 rounds, and a turn that
hits the bound says so rather than spinning.

A tool that fails tells the model it failed. A tool that hides its failure
teaches the model to believe it.

## Layout

| file | what it holds |
|---|---|
| `model.blood` | the model client: one chat step, tool specs, message shapes |
| `tools.blood` | the tool catalogue |
| `toolsets.blood` | the groups of tools, and which are on |
| `exec.blood` | running a tool and reading its arguments |
| `memory.blood` | the long-term memory (SQLite) |
| `sessions.blood` | the conversations and their messages (SQLite) |
| `skills.blood` | reading skill files and their instructions |
| `config.blood` | the agent's own settings (SQLite) |
| `cron.blood` | the scheduled jobs and their run history (SQLite) |
| `improve.blood` | the self-improvement loop: the cases, the rounds, the arbiter (SQLite) |
| `approvals.blood` | the gate: the rules, and the calls waiting for a person (SQLite) |
| `schedule.blood` | reading schedules and computing the next run |
| `scheduler.blood` | the loop that fires the jobs that are due |
| `artifacts.blood` | what the agent produced (SQLite) |
| `inbox.blood` | the results that arrived (SQLite) |
| `runner.blood` | the agent loop and the system prompt |
| `api.blood` | the HTTP service and the layer that answers it |
| `main.blood` | the command line |
| `agent_tests.blood`, `agent_tests2.blood` | 42 tests, two of them through the real router |

## Verified

| check | result |
|---|---|
| `ask "What is 2+2?"` | `4` |
| `ask "use list_dir ..."` | named the real `.blood` files |
| `remember` in one process, `recall` in the next | recalled it |
| a two-turn session | turn 2 answered `PURPLE ELEPHANT` for a fact from turn 1 |
| a scheduled job | fired on its own, answered `CRON_FIRED`, delivered to the inbox |
| the shell toolset switched off | the model reported it had no shell |
| the `blood` skill switched on | 9,141 prompt tokens, and it answered `blood build` |
| `write_file` | recorded an artifact with the right title, path and session |
| a hardline command | refused, the model told, the turn carried on to an answer |
| a question | the turn stopped with a `pending_approval` and the reason |
| approving it | the tool ran and the turn resumed to a final answer |
| denying it | the tool did NOT run and the turn still finished |
| the loop | incumbent 8,8,8 → candidate 9,9,9 over three runs each: kept |
| the loop's improvement | the same agent, outside the loop, gave the bare value in 5 of 6 runs |
| the loop through the fleet | `zephyr submit --kind improve` ran a round end to end and reported it |
| the loop refusing a change | two live rounds tied, and it said "no round found a real improvement" |
| the benchmark | left the agent's real memory untouched (0 facts) and kept its own |
| the agent's environment | told it it is in cmd.exe, so it stops reaching for `grep` |
| the agent scored by another suite | 5/5 on the harness's smoke suite, and 2 of 5 failing on its negative one |

`blood test` 152/152, `blood lint` clean on this package's own code.

## Notes on Blood

Things that cost a compile cycle here, so the next program does not pay for
them:

- `loop` is a reserved word, so the agent loop lives in `agent.runner`.
- A layer cannot call its own helper *methods*. Use free functions that take
  the layer's state as an argument.
- A layer that serves HTTP cannot reach `std.sys.Env`: the server runs
  handlers on worker threads and `Env` is not `shareable`. Read the
  environment at the root and carry the value in the config.
- `blood test` runs the tests in PARALLEL: two tests sharing one SQLite file
  fight over it, so each test gets its own.
- Opening the SAME SQLite database twice while the first handle is open locks
  it against itself. Read the row back through the handle you already hold.
- A `test` block takes no `needs`/`fails` clause: the services go in a
  `provide { .. }` inside the body.
- `Option<T>` encodes as `null`, not as an absent key.
- `str` has no `.slice`: use `s[a..b]`, `std.text.find`, `std.text.trim`,
  `std.text.lower` and `std.text.byte`.
- `fork { .. }` needs a `scope { .. }` around it, and the scope joins on
  exit — so a forked task that must outlive a block does not fit.
