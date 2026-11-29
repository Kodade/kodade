# ADR 0052: Sidebar projections and terminal pane rules

Status: accepted
Date: 2026-11-29

## Context

The v1 and v2 sidebars share chrome and rows under `src/components/sidebar/` and
`src/components/workspace/`. `TerminalPane.tsx` shows the registry-owned
terminals for the selected workspace.

## Decision

- Workspace cards (`workspace/projection.tsx`) list PTY sessions only. KödChat
  threads and KödWork tasks are sessions too but have their own rows, and
  listing them here would add empty "Workspace N" cards.
- `sidebar/terminals.ts` nests a split terminal under its root through
  `workspaceId`. A split whose parent is itself a split has no group to join, so
  it is promoted to a root rather than dropped. Terminals embedded in a chat
  thread or task workspace belong to it and never list on their own.
- A row's status dot treats `needsLogin` as higher than run status, since an
  unauthenticated thread needs the user even when its run finished cleanly. A
  renamed session always shows its name; otherwise the loaded title is used once
  the thread has messages, and an empty thread reads "New chat", never the
  provider-numbered session name that exists only so the provider can be
  inferred before the transcript loads.
- Closing a root closes its split group; a split child closes alone. Opening a
  task selects the Task tab first and then switches, leaving the active project
  and open chat workspace untouched.
- `workspace/metadata.ts` derives sidebar copy only from low-sensitivity
  projection metadata. Never add terminal output or an inferred approval
  request to it.
- The projection hook holds the previous scalar output when it is identical so
  the sidebar does not re-render every clock tick, and it is mounted only in full
  mode so the compact rail never starts a projection clock.
- Remote host management lives in Settings → Advanced → KödSSH. The sidebar's
  remote section is the saved remote-project tree, and plain SSH sessions stay
  ordinary workspace cards. Project colors come from `colors.ts`; the chrome is
  semantic so it re-skins with every theme.
- `TerminalPane` never tries to display a terminal for a selected chat thread,
  which owns no PTY host. With a chat selected, "New terminal" embeds the
  terminal in that chat's workspace and keeps the chat selected, so the sidebar
  does not grow a second row for what the user sees as one workspace. With no
  chat selected, the click is a project-scoped terminal request, because the
  chat-first runtime's `addSession` gate refuses without the flag.
- A project switch returns to one terminal; other sessions keep running and
  stay reachable from their cards. Sidebar selection focuses an existing split
  leaf, and selecting another workspace starts it in a one-pane view.
  `activeSessionId` is read only at the project boundary on purpose. The native
  drop listener is app-wide, so the pane registers its content host for hit
  testing instead of adding a competing drag listener.
- Remote preview tab labels split on `/`, since a remote path always uses it, not
  the local platform's splitter. KödWork tab labels use the task's distilled
  title, never the outcome text. Image and PDF files go to native viewers, never
  CodeMirror; `editor/language.ts` keeps those extension decisions in one place.
- The tab close button is `pointer-events-none` while hidden, so a click on the
  invisible × activates the tab instead of closing it.

## Consequences

- Terminals in one workspace appear as a single sidebar row regardless of how
  many shells it holds.
