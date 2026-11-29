# ADR 0072: KödMem capture, store, and onboarding

Status: accepted
Date: 2026-11-29

## Context

KödMem records low-sensitivity project facts and manages per-workspace
knowledge surfaces. The rules were comments in `src/memory/`.

## Decision

Capture (`src/memory/capture.ts`):

- The default capture adapter is conservative. Its type cannot carry terminal
  text, keystrokes, file bodies, environment, clipboard, or credentials.
- The sidebar projection consumes the full foreground fact. A separate bridge
  persists only the low-sensitivity state transition and session ID.
- The browser has no cancellable close event. Without Tauri, capture flushes
  the final project-close record on `visibilitychange` to hidden and
  `pagehide`, plus a periodic timer while hidden as a safety net for browsers
  that throttle those events. The timer flushes only while hidden, so a long
  working session is never false-closed. The daemon keeps the session alive
  regardless.
- Tauri gives close-request handlers a cancellable event. Capture records the
  final close before destroying the window. A timeout keeps a broken local
  database from holding the window open.
- The handler calls Tauri `destroy`, which force-closes without another close
  request. `Window.close` would recurse into the handler and can be serialized
  behind the original native close request on Windows.
- If capture fails, the window is still alive, so a later native close request
  can retry. The handler never swallows every later close attempt.

Store (`src/memory/store.ts`):

- The knowledge surface resolves on demand from the KödMem settings surface.
  Loading a workspace never resolves or creates it, so existing setups stay as
  they are. A workspace switch never carries it over.
- A failed resolve is not "no surface". The store keeps `knowledgeSurface: null`
  ("this workspace has no surface") apart from the failure state, so the UI
  never offers setup to a workspace that may already have one.
- Enabling is idempotent. A retry after a scaffold failure finds the existing
  surface and re-applies only the plan. The surface is published before the
  scaffold runs, because once it exists the workspace really is local, even if
  creating its files then fails.
- Refresh reloads the dashboard from the shared SQLite store without resetting
  the inspector or search selection. KödMCP writes from another process, so
  refresh is separate from the initial load.
- The settings surface owns the polling lifecycle: start on mount, stop on
  unmount, with the interval kept in the store so tests can prove it never runs
  while Settings is hidden. A stopped pane ignores a late dashboard response.

Onboarding and config:

- `src/memory/agent-onboarding.ts` always inspects both project-local targets.
  A newly installed global skill must not hide a stale or modified
  Ködade-owned project copy that takes precedence in the client. Install order
  is workflow, then instructions, then machine-local discovery config. Removal
  reverses it.
- `src/memory/mcp-config.ts`: the MCP server finds Ködade's app-data database
  itself. The client config only scopes the server to the workspace and records
  the CLI name for audit provenance. Codex has one global config, so each
  workspace gets a distinct entry and the safe merge never confuses two roots.

## Consequences

- New capture fields need a privacy review against the first rule above.
- Store tests cover the failed-resolve and retry paths.
