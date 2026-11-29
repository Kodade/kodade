# ADR 0030: Agent stream dialects and the shared engine

Status: accepted
Date: 2026-11-29

## Context

KödChat reads each agent CLI's structured stdout and turns it into one
provider-neutral event union. Each CLI prints a different shape, and several
behaviors that look like bugs in the adapters are deliberate answers to how
those CLIs behave.

## Decision

**Seam.** `src/agents/contract.ts` defines the adapter contract. It is separate
from `HarnessAdapter` in `src/harness`: that one manages a CLI's config files,
this one reads its live output. Both are thin per-CLI maps over shared code, and
argv knowledge stays in `providers/catalog.ts`. Anything a dialect reports that
has no place in the event union is dropped, not guessed at. A parser is created
per run because dialects that stream partial content must remember block
indices and open tool calls between lines.

**Authoritative events.** `message-complete` replaces whatever deltas
accumulated, which lets a dialect with no deltas (Codex, OpenCode) work
unchanged. Claude (`claude.ts`) streams from the raw `stream_event` frames but
takes truth from the assembled `assistant` envelope, the only place tool
arguments arrive as parsed JSON, so `input_json_delta` fragments are ignored.
Grok (`grok.ts`) sends deltas with no ids and no envelope, so the parser
assembles messages itself under synthetic ids and flushes the buffer at a
boundary. A Grok command that fails still reports status `completed`; the
failure is in `rawOutput.exit_code`, so both are checked. Grok `usage` frames
are ignored because the `end` frame's usage is cumulative.

**Exit is terminal, not `result`.** Claude can report a `result` while delegated
work is still running. The native process exit is the only terminal signal for
KödChat run ownership (the exit callback in the contract). The engine guarantees exactly
one `done` per run so the store settles a thread on one signal however the
process ended; a CLI that prints an auth complaint and exits 0 produced no
answer and gets the login path instead of an empty bubble.

**Codex warnings.** Codex reports config warnings as `error` items and then
completes the turn normally. `codex.ts` holds those back: if the turn completes
they were warnings and are dropped, and if the run dies without a terminal frame
they are shown with the exit failure. Otherwise every thread on such a machine
would be flagged "needs you".

**Argv and stdin (`engine.ts`).** The user's prompt always goes over stdin, so
argv never contains user text: no quoting, no length limit, no chance of being
read as a flag. The one value in argv is Ködade's background prompt, passed as a
single-token `--flag=value` so text starting with `-` cannot parse as an
option. Argument order is load-bearing for subcommand CLIs: base options,
access flags, thinking args, and the background prompt come before the model and
the resume subcommand, because `codex exec --json --model X resume <id> -`
parses and the same flags after `resume` do not. A thinking level the model no
longer offers is dropped rather than handed to a CLI that would reject the run.
The background prompt is passed on every spawn because each turn is a new
process that rebuilds its system prompt from argv. For the stdin fallback
(OpenCode) `promptWithAmbient` prepends it to a first-turn prompt only, inside
explicit delimiter tags, because resumed turns already carry it in the CLI's
session history.

**Quoting.** `fill` uses a function replacer, because string replacement
expands `$&` and similar sequences and would corrupt a prompt before it reaches
the CLI. `tomlString` escapes control characters in basic strings, because an unescaped one
makes the value fail to parse and fall back to a raw literal.

**Tool results** are capped by `clampToolResult` so one `cat` of a large file cannot
bloat the persisted transcript. Non-JSON stdout lines (banners, warnings) are
skipped.

**Auth failures** are the one error class with a different remedy (log in
through the CLI in a real terminal), so the engine matches a shared vocabulary
instead of per-dialect wording. Ködade never proxies credentials.

**Ollama** is chat-capable over local HTTP and has no child-process parser, so
the process-adapter registry lists CLI providers only.

**Fixtures.** `src/agents/fixtures` holds NDJSON captured from real runs,
loaded as raw text so tests parse the exact bytes the CLIs printed. Machine
specific noise (tool inventories, local paths) is stripped; event shapes are
untouched. New dialect fixtures follow the same rule.

## Consequences

- A new CLI is a `stream` block in the catalog plus a dialect file only when its
  output shape is new.
- Changing argument order in `buildAgentArgs` can break resume while every flag
  is still present.
