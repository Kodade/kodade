# ADR 0091: Sessions, workspaces, and selection

Status: accepted
Date: 2026-11-29

## Context

A session in `src/store/projects.ts` is a terminal, a KödChat thread, or a
KödWork task. Only terminals own a PTY. The sidebar groups split terminals
under one workspace, names sessions automatically, and restores them after a
restart.

## Decision

- Session `kind` is `"pty"` (absent), `"chat"`, or `"work"`. Chat and work
  sessions are sessions so they inherit sidebar grouping, naming, workspaces,
  and persistence, but they own no PTY. `addSession` never calls
  `registry.open()` for them, and every registry open, close, resize, and
  foreground poll path must skip them (`ownsNoPty`).
- A KödWork task is created in the background and never changes the selection.
  KödWork is local-only for now: `addSession` refuses a pinned remote project
  rather than spawn against the wrong filesystem.
- Split terminals share the root terminal's `workspaceId`. The root omits it,
  so its workspace id is its own id and old documents stay one workspace per
  session. Closing the first terminal promotes a sibling and retargets the
  rest so the group survives a restart. `adoptTerminalGroup` re-parents
  a standalone group only when its root is a plain terminal.
- Only persisted identity (id, name, lock, remote flag, kind, workspace) is
  saved. `exited` and `autoName` are runtime only. Local sessions are revived
  by id when their project becomes active; the last revived becomes active.
  Chat and work documents load lazily when their pane opens.
- Remote SSH sessions are never revived, because the ssh process died with the
  app and a revived one would be a local shell labelled `ssh <host>`. The
  `remote` flag is stamped at creation from the `ssh ` base-name prefix, and
  for old documents on read, and it survives a manual rename. Selecting a
  remote project is navigation only; the user opens its first session
  explicitly.
- A manual rename locks the name. Auto-naming never touches a locked session,
  and a successful rename clears any auto-name.
- The foreground poller runs one cycle per tick over visible sessions (active
  project plus expanded projects). Each cycle claims a monotonic token before
  awaiting, and a result applies only if no newer cycle started. A late result
  never restores an auto-name on an exited row. Locked sessions still report
  activity; only their visible name is protected. A failed lookup counts as
  idle.
- In the chat-first runtime (`autoStartTerminal` false), a chat-owned terminal
  selects as its chat, and a project-scoped standalone terminal selects as
  itself. A PTY-less session never steals selection. A dangling owner is not
  selectable. Only an explicit request (`projectScopedTerminal`, or a `workspaceId` naming
  a live session) may open a project-scoped terminal; implicit auto-spawn stays
  blocked.
- A chat-less CLI launch reuses a live standalone terminal whose name matches
  the launch base, so each provider gets its own shell and one provider's login
  is never typed into another's prompt. A chat-owned launch stays on the chat;
  a project-scoped launch selects its terminal.
- Lifecycle callbacks (`onSessionRemoved`, activity and KödMem hooks) receive
  ids, provider names, and metadata only, never PTY output, command text, or
  transcript text.
- Pane geometry is app-level, so switching projects or chats does not move it.
  Switching projects only changes what is visible; background sessions keep
  running.

## Consequences

- New session kinds must opt out of PTY paths through `ownsNoPty`.
- Remote KödWork and remote session restore are separate features.
