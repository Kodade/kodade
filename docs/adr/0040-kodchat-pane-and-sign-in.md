# ADR 0040: KödChat pane, thread ownership, and sign-in

Status: accepted
Date: 2026-11-29

## Context

`src/components/chat/ChatPane.tsx` is the primary agent surface. Its terminal
split, selection rules, titling, and sign-in remedy rest on invariants that
the code alone does not state. They were recorded as comments.

## Decision

Terminal and selection:

- The terminal did not go away. A header toggle in `ChatPane` opens a split at
  the bottom and scopes the existing `TerminalPane` to the chat thread, so the
  registry keeps owning the xterm hosts and the sidebar is unchanged.
- Terminal visibility belongs to the chat that owns the PTY. Switching threads
  never reveals another thread's shell.
- The v2 Code tab renders its own terminal window, so `ChatPane` suppresses the
  in-pane split there to keep one terminal surface. When the chat needs a real
  shell (provider login), it asks the host through `onTerminalRequest` and the
  host shows its terminal. See ADR 0042.
- The nested chat/terminal group is transient. Root pane sizes keep a durable
  four-slot contract, and a thread-local split must not alter it.
- Local PTYs are never root workspaces in the chat-first app. Pinned SSH
  projects keep their standalone terminal workflow. When a generic terminal
  creator selects a child PTY of a local chat, `ChatPane` repairs the selection
  at once so no full-pane terminal flashes.
- Selecting a standalone terminal, or nothing, does not blank the window. The
  project's latest thread stays on screen, and the composer still targets that
  thread, so nothing is sent to a terminal.
- Starting a chat while a standalone terminal is on screen adopts that terminal
  group, so the pair stays one workspace with one sidebar row.
- A click on the active, expanded thread row collapses it. `setActiveProject`
  force-expands on every call, so a handler that toggles after calling it could
  never collapse a row. `ChatThreadsSection.test.tsx` pins this.
- The archived embedded browser is not shipped. Without the pane, links open in
  the OS browser instead of nowhere.

Threads and prompts:

- A session's provider comes from its name ("claude 1"), the creation-time
  convention the terminal launcher also uses. The settings default is used only
  when the provider cannot be determined, and it drives new threads.
- Composer drafts are transient but owned by the thread they belong to.
- Attached paths ride inside the prompt text. Headless agent CLIs take no file
  arguments, but each can read a path it is told about.
- Only the first user message titles a thread. The check happens before the
  send, so later turns never push a stale title over a manual rename, and a
  manual rename locks the name. This is the only place transcript-derived text
  leaves the chat store. It stops at the projects store, and `renameSession`
  emits no Activity fact, so KödMem never sees it.
- After a turn settles, `ChatPane` refreshes KödChat's own read-only projection
  of the workspace diff. It reports the current diff, not agent attribution,
  and cannot disturb the branch or PR scope open in KödPR.
- `ProviderLogo` builds fallback monograms from display-safe initials of the id
  segments, because "kodade-local" would otherwise need an umlaut on the ASCII
  side.

Transcript:

- `ChatTranscript` follows the stream keyed on the last entry's length as well
  as the entry count, so a growing assistant message stays pinned to the bottom.
- Tool activity is derived from persisted rows rather than stored as another
  transcript shape. A text, thinking, plan, or error row ends the group. Tool
  arguments are shown verbatim so a user can audit what an agent did.

Sign-in:

- An auth failure is the one error with a real remedy: log in through the CLI's
  own flow in a terminal. Ködade never proxies those credentials.
- The sign-in button in a chat failure card, a KödWork failure card, and
  `ProvidersSection` all use the shared helper in `src/providers/login.ts`, so
  a remote project gets the remote-aware command and session. The login
  terminal hosts at project scope, so the button needs an open project, not a
  selected chat. Ollama has no sign-in; its button starts the local server and
  keeps its own chat gate.

## Consequences

- Moving the terminal or changing selection rules must keep these properties,
  and `ChatPane` tests assert most of them.
- A new provider needs no sign-in code beyond its entry in the login helper.
