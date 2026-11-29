# ADR 0084: Project and session persistence contracts

Status: accepted
Date: 2026-11-29

## Context

`src/store/projects.ts` persists projects, sessions, layout, tabs, and
preferences to a storage document and revives them on launch. The store tests
in `src/store/projects.test.ts` and `src/store/launch-in-session.fixtures.test.ts`
pin the rules below. They are contracts with data already on disk and with the
terminal registry.

## Decision

- Hydration versus the user: a mutation made while hydration is pending waits
  for it through the mutation gate, then merges into the loaded document. The
  user's fresh add and selection win over the stale document, and the merged
  list is written back. Writes are chained so a later write never overtakes a
  stalled earlier one. The shortcut that can run before `initApp()` hydrates
  must wait instead of overwriting the saved document. Session intent is
  recorded even when a click does not change the value, so hydration cannot
  re-apply a saved opt-out (for example the v2 shell flag).
- Persisted documents are validated on load: malformed entries are dropped,
  unknown projects are ignored, and nothing throws. Voice preferences compare
  `commandAutoConfirm` too, or a change to only that field would be treated as
  a no-op and never persisted. Terms added by users are capped on write and on
  load, since the UI places no limit.
- Session identity (id, name, lock) persists so a restart recreates local
  sessions with stable ids. Only the active project's sessions revive at boot;
  others revive on activation, and a persist in between keeps their saved
  sessions. A session that has exited stays listed but is not revived. Remote
  SSH sessions persist but are not revived, because reviving the identity
  would start a local shell labelled as the remote host. A remote marker, not
  the name prefix, identifies them. A removed project drops its saved
  identity, so re-adding the path starts fresh. Session `kind` (chat thread,
  work task) is an additive field: terminals carry none, so older documents
  load unchanged. Chat and work sessions open no terminal host.
- Session names count per base ("claude 1", "claude 2") and never recycle a
  live name. Auto-naming never touches a locked session, ignores a late result
  for a session that has since exited, and drops a stale older poll batch via
  an ordering token. Polling covers only sessions on screen, skips when hidden,
  and schedules once.
- Shell v2 default: absent or invalid shell fields mean the v2 shell is on.
  The legacy `shellV2` field was written on every persist while the default
  was off, so a stored `false` is not an opt-out. A v1-only session does not
  freeze a derived v2 layout document; using the v2 shell does, and the layout
  is remembered when switching back.
- Login terminals (`launchInSession`, `canOpenLoginTerminal`): a login shell
  hosts at project scope, so an active project can open one with no chat
  selected. A live standalone terminal of the same provider is reused; a
  different provider gets its own shell so a login command never lands in
  another's prompt. An exited terminal is never written to. Background task
  runs are never taken as the selection by activating them.
- The terminal-launch callback never carries the launched command or PTY data.
- The "send" voice command writes through the terminal registry directly. Its
  rejection for a closed or never-opened session must not become an unhandled
  rejection; "send" does nothing, like any out-of-range voice command.

## Consequences

- Changing a persisted field needs a read path for the old form, because
  documents on disk are never migrated eagerly.
