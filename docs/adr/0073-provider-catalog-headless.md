# ADR 0073: Provider catalog and headless runs

Status: accepted
Date: 2026-11-29

## Context

`src/providers/catalog.ts` is the product data for each agent CLI. Many of its
rules came from reading the shipped CLIs' `--help` and from live runs. They were
comments beside the entries.

## Decision

Catalog shape:

- Provider data lives in TypeScript. Detection and launch are generic.
- A provider's `stream` recipe is its "works in KödChat" capability. A provider
  without one launches in a terminal and has no chat adapter. `{session}` and
  `{model}` are substituted at spawn. The prompt is never an argument. It goes
  to stdin, which Rust then closes.
- The user chooses the permission posture per thread, never silently. A
  headless `-p` run cannot answer a permission prompt, so any tool the posture
  does not pre-approve is auto-denied. Each level maps to the CLI's own flags
  in `accessArgs`.
- Resume arguments land after the base, model, and thinking arguments. Order
  matters for subcommand CLIs.
- Speed modes omit the default so choosing it keeps the CLI's normal behavior.
- Dynamic model discovery runs a read-only CLI command through the same
  login-shell boundary as a chat turn. Catalog ids are never guessed or
  written into provider config. The picker always keeps a Default escape hatch.
- The background system prompt (issue #63) uses `via: "args"` when the CLI has
  a flag, because argv keeps the note out of the visible conversation. The
  `stdin-preamble` fallback applies on the first turn only, since the CLI keeps
  earlier turns on resume. A TOML-valued `-c key=value` override is wrapped as
  a TOML basic string so a value like `true` or `[1, 2]` is not parsed as TOML.
- Ködade types the CLI's own sign-in command into a real terminal. It never
  sees or stores the credential. Remote providers install the bundled KödLocal
  as `kodade-local` on the host, and KödSSH runs commands in the remote shell.
- The provider's harness locations are separator-free templates resolved at
  scan time (`harness/locations.ts`).

Per CLI:

- Claude: `--output-format stream-json` needs `--print` and `--verbose`.
  `--include-partial-messages` adds token deltas. `--resume <id>` continues the
  id from the stream's `system/init` frame. The Standard level pairs
  `acceptEdits` with `allowedTools` so commands and out-of-project reads run.
  `--effort` is session-wide, so every model offers the same levels.
  `--append-system-prompt` is passed on resume spawns in the single-token
  `--flag=value` form, because an override that starts with `-` would be parsed
  as another flag. Config: `~/.claude`, `<project>/.claude`, `CLAUDE.md`,
  `<project>/.mcp.json`, and user-scope servers in `~/.claude.json`.
- Codex: `codex exec` reads stdin when no prompt argument is given, and the
  resume subcommand needs an explicit `-`. Exec options precede `resume`, so
  resume arguments are appended last. `--skip-git-repo-check` keeps chat
  working outside a git repository. The sandbox is Codex's access story, so
  levels map to sandbox choices, and full is the documented bypass flag. Codex
  has no effort flag, so `-c model_reasoning_effort` carries it, and
  `developer_instructions` carries the background note. It is additive, so
  AGENTS.md still loads, and a resumed session stores it once as session config.
  Instructions: `~/.codex/AGENTS.md` and `<project>/AGENTS.md`; MCP servers:
  `[mcp_servers.*]` in `~/.codex/config.toml`. `.agents/skills` is the current
  cross-agent standard, and `~/.codex/skills` stays in discovery so existing
  installs remain visible. Codex custom agents live in `~/.codex/agents` and
  `<project>/.codex/agents`, and KödLocal cannot run them, so they stay out of
  its inventory.
- Grok: `--output-format streaming-json` with the prompt on
  `--prompt-file /dev/stdin`, and `--resume <id>` from the stream's `end` frame.
  `--rules=…` uses the `=` form, since `--rules "- Be concise."` is rejected
  with "unexpected argument '- '", which would break every Grok spawn for a
  bullet-list override. Grok reads project AGENTS.md and keeps GROK.md
  compatibility. Its skills root is `.grok/skills`, and user MCP servers live
  in `~/.grok/config.toml`.
- OpenCode: `opencode run --format json` accepts piped stdin and resumes with
  `--session`. Its `plan` agent is read-only by policy. `--auto` approves only
  permissions the user's config does not deny, and Ködade never writes or
  loosens that config. There is no system-prompt flag, and the on-disk
  `instructions` config is off limits, so the note rides the first turn's
  stdin. Global config is `~/.config/opencode` on every platform, Windows
  included, because it resolves through `xdg-basedir`, which has no win32
  branch. So the home-relative template needs no `windows` override.
- Ollama: bare `ollama` prints help and `run` starts an interactive model.
  Bare launch is the safe choice because the user picks the model.
- KödLocal launches through the user's login-shell Node, and Rust owns the
  daemon binary separately. It follows Codex's global file and skills
  locations exactly so the matrix and headless prompt cannot drift onto a
  second convention. It is a read-only harness adapter.

Store and sign-in (`src/providers/store.ts`, `src/providers/login.ts`):

- Launch and detection dependencies are injected, so the store never imports
  the projects store (one-way dependency).
- A model chosen at launch applies to that terminal only and never updates
  persisted preferences.
- KödLocal detection needs more than a PATH probe: Node launches the CLI, and a
  bundled or reachable model daemon makes the provider usable. Desktop has
  bundled helpers, while KödSSH targets need `kodade-local` on their own PATH.
  The active remote project uses the remote path even in the desktop build.
- The entitlement selector defaults closed when omitted, so a caller cannot
  expose a Pro backend by building the store without the real selector.
- Only the newest detection run may publish results, so a slow older run cannot
  overwrite a fresher one or clear `detecting`.
- PTY launches are typed into the user's login shell. Double quotes preserve
  app paths with spaces, and the one interpolation character is quoted so an
  unusual install path cannot alter the command.
- A login terminal needs an active project, because a login shell hosts at
  project scope. A remote project always opens its own session.

## Consequences

- Each flag was verified against a specific CLI version. Re-check a flag when
  that CLI's major behavior changes.
- `loginCommandFor` rewrites the leading binary of `provider.login` with
  `provider.remote.bin` for a remote host, and uses `remote.launch` when the
  provider has no login line.
