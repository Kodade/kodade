# ADR 0115: The workspace row's + creates a chat

Status: accepted
Date: 2026-11-29

## Context

Each workspace row in the v2 sidebar has a `+` button. It creates a chat
thread. A terminal and a task could also start from the sidebar, so the
button could grow a menu (chat, terminal, task).

## Decision

- The `+` stays chat-only and keeps the labels "New chat in <workspace>" and
  "New chat". It opens no menu.
- Terminals start from the Code tab's own "New terminal" button.
- Tasks start from the Agents tab.
- Revisit only if users look for terminal or task creation in the sidebar.

## Consequences

- One click on the row's `+` is one new chat, with no menu to learn or
  maintain.
- `WorkspacesSidebar.test.tsx` asserts the `+` adds exactly one chat session
  and shows no menu.
