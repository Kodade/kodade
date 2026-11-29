# ADR 0078: App store wiring

Status: accepted
Date: 2026-11-29

## Context

`src/store/appStore.ts` wires the real stores, the Tauri IPC seam, and the app
lifecycle. Its ordering and privacy rules were comments.

## Decision

- Closures that read a store declared lower in the file (the files store, the
  chat and task document stores) read it at call time, so declaration order
  is safe.
- Removing a project prunes the files store's per-root tab closure, so a
  removed and re-added folder starts with no stale tabs. A closed KödChat
  thread takes its transcript document with it, and a closed KödWork session
  takes its task document.
- KödChat and KödWork activity hooks are the privacy boundary. They forward
  ids, the provider id, and a fixed short status reason, never transcript,
  outcome, or progress text, so the Activity module and KödMem never see it.
  Transcripts and task documents live in their own per-thread and per-task
  documents, and the projects store owns each one's identity as a session of
  kind `chat` or `work`. KödChat's working-tree read after a completed turn
  stays separate from KödPR, so a passive refresh cannot switch the user's
  selected branch or PR review scope.
- The background prompt (#63) is read fresh for each spawn, so a settings change
  applies to the next turn without a restart.
- Global navigation includes only local chats. Pinned remote projects keep
  their standalone terminal workflow. A global voice command cannot see a
  ChatPane's thread-local split, so it stays unavailable rather than starting a
  shell the user cannot see.
- Each KödWhisper voice command maps onto an existing app action, so voice
  inherits the same guards as the keyboard and sidebar and never opens an
  unguarded route. `send` writes a lone carriage return through the same PTY
  write path dictation uses, with no synthesized keys. `registry.write` rejects
  for a dead session, and the wiring catches that so a stale `send` no-ops
  instead of surfacing an unhandled rejection. An out-of-range index is also a
  no-op. KödWhisper stores its compact preferences in the existing app-data
  document so model and review choices survive restarts.
- KödHarness always scans every adapter, so the free-tier lock row can name
  "codex and grok also detected". Entitlements gate what the pane renders, not
  what it scans.
- KödPR review runs the allowlisted read-only git shapes and refreshes from the
  same fs-watch seam as the file tree, debounced. Reviewed checkmarks persist
  through the projects document keyed by project path, with the schema and
  pruning rule in `store/projects.ts`. PR scope uses the same allowlisted `gh`
  surface as the GitHub pane. Send-to-agent writes the compiled fix prompt to a
  live session's PTY through the terminal registry.
- Re-rooting the file tree comes first, then restoring persisted tabs. Restore
  needs the new root path and bails without it. Restore runs only when the files
  store has nothing open for the root, so a return visit within a session keeps
  its live tabs.
- When CodeMirror has focus, its own `Mod-s` keymap owns save and the global
  handler defers, so save never fires twice.
- A v2 Task tab (#95, #97) never switches the active project or opens a
  files-store tab. A task notification means "look at this", not "go to this
  project". The v1 shell has no top-level tab, so it jumps to the project and
  opens the task in the Editor pane's tab strip.
- Connections (#64) enable an MCP server through the guarded KödHarness review
  flow. The connection store never writes CLI config.
- Provider launch delegates to the projects store, which owns sessions. That is
  the one-way seam the providers store depends on.
- `initApp` is the one-time bootstrap and is guarded so React StrictMode's
  double effect cannot run it twice. The KödBrowser agent wiring is installed
  where the embedded browser exists. In an archived build it removes what older
  builds installed, so agents stop hearing about a pane that is gone.
- Ollama's availability is its loopback HTTP service, not whether a CLI is on
  PATH. That check is safe in public builds and gives Settings and the composer
  an actionable start-or-install state.
- KödWork listens for run events for the app's lifetime so a task keeps
  progressing while the user works elsewhere. The listener is development-gated
  and the public build never subscribes.
- Shutdown persists the final active-project close record. Desktop uses
  Tauri's cancellable close request, bounded so shutdown never waits
  indefinitely on local storage. A browser preview uses lifecycle events
  because it has no cancellable native close request.
- `hydrate()` shields its own failures, so drag-and-drop registration still
  runs. It may set the active project without a change event the subscriber saw,
  so the tree is pointed at it explicitly on first boot.

## Consequences

- A new activity hook forwards ids and a fixed reason only.
- A new voice command wraps an existing guarded action.
