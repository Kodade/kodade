# ADR 0027: Activity model, agents store, and CLI dialect tests

Status: accepted
Date: 2026-11-29

## Context

`src/activity/`, `src/agents/agents-store.ts`, and `src/agents/adapters.test.ts`
carried comments about privacy limits, projection rules, and the reasons behind
specific CLI arguments.

## Decision

Activity (`src/activity/`):

- The activity model accepts only low-sensitivity metadata: never terminal
  text, file contents, keystrokes, or paths. Ingress adapters keep transport
  and store details out of `ActivityModule`; the workspace root on an incoming
  fact is routing-only, resolved to a registered workspace by app wiring and
  removed before the fact reaches the module.
- The last accepted explicit attention report is tracked apart from terminal
  activity, so delayed provider or MCP reports cannot overwrite newer
  attention. Terminal output from a non-selected session becomes unread but is
  never enough to infer needs-user.
- Card sizing keeps transient projection bookkeeping (never persisted) so a
  one-poll status blip does not shrink a card at once. A recently active
  session gets a short settling grace after its recency boundary, computed
  during projection without a timer or state mutation.
- The performance guard in `activity.test.ts` warms up once, then takes the
  minimum elapsed time over several runs. The minimum is robust to scheduler
  noise and CI contention, while a real complexity regression raises it too.
  The minimum is about 0.25 ms on a dev laptop, so a 5 ms budget leaves about
  20x headroom.

Agents store (`src/agents/agents-store.ts`): the persona store
(`persona-store.ts`) is the source of truth and owns persistence; the Zustand
store is a thin, subscribable mirror, like the KödWork store. Personas are
mirrored per scope key (`app` or `project:<id>`) and only when something asks
for that scope, so an app with hundreds of projects does not sync lists it is
not showing. `load()` re-mirrors every scope touched so far, which fixes a
first-open race where a workspace scope was synced before the read finished.
Mutations return `null` and set `mutationError` instead of throwing so the
editor can show the message inline; the error clears on the next successful
mutation or when the editor target changes. `selectRun` bumps a counter on
every call, even for the same id, so reopening a run while the editor is up
still brings the run area back. A document found unreadable (corrupt or from a
newer version) is reported so the tab does not show an empty "no personas"
state.

CLI dialects (`src/agents/adapters.test.ts`): parsing is driven by NDJSON
captured from the real shipped CLIs in `fixtures/*.jsonl`, so a changed stream
shape fails here and not as an empty chat pane. The tests pin these facts:

- Deltas arrive before the assembled block and share its id.
- A completed item with no prior start still opens its card.
- Codex emits config warnings as `error` items and then completes normally;
  treating them as failures would leave every thread flagged "needs you".
- A failing command can report status `completed`; the failure is in
  `rawOutput.exit_code`.
- Each CLI words "signed out" differently, and all must reach the transcript's
  auth card, the only in-chat path back to sign-in (issue 63).
- Standard access must pre-approve commands and out-of-project reads because
  headless `-p` runs cannot answer a prompt and would otherwise deny silently.
  The default posture never bypasses approvals.
- Order matters for `codex exec resume --json` (exec options precede the
  resume subcommand). Effort flags were verified against claude 2.1.223 and
  codex 0.146.1, and a model whose registry caps at `xhigh` must not receive a
  stale `ultra`.
- The background prompt (issue 63) leaves spawns byte-identical to the earlier
  construction when it is off. Override text is one argv token attached to its
  key, because `grok --rules "- Be concise."` fails when a leading bullet is
  parsed as an option. Templated values are substituted with a function, not a
  string, because `String.replace` expands `$&` and `` $` ``. A control
  character in a TOML basic string is escaped; tabs and newlines keep their
  short escapes. The override flag rides every spawn because each turn is a new
  process, and it does not accumulate per resume: a live run of one fresh codex
  turn and two `exec resume --last` turns recorded the marker once in the
  rollout. A resumed session already carries the note in its history.
- The catalog coverage test walks every chat-capable CLI for a verified
  argv or stdin mechanism. Ollama has no argv, so its note is injected as a
  system message by its chat transport (asserted in `chat/store.test.ts`).

## Consequences

- Adding a provider needs a captured fixture and entries in these tests.
- The activity model's metadata-only rule applies to any new adapter.
