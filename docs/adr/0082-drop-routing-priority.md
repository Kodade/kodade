# ADR 0082: Drop routing priority

Status: accepted
Date: 2026-11-29

## Context

`src/store/drop-routing.ts` decides where an OS file drop goes. The terminal
split renders inside the chat pane, so both rects contain the drop point.

## Decision

- A drop on the terminal pastes into the active session only when a live
  session exists. With no project yet, or an exited shell, it falls through to
  normal routing, so dropping a folder on an empty terminal still adds it as
  a project.
- The terminal is checked before the chat pane. The more specific target wins.
  A chat-pane drop attaches the files to the composer.
- Directories still paste when dropped on a terminal.
- Every other window location keeps the behavior from before terminal drops.

## Consequences

- Reordering the checks breaks terminal drops. The pane tests in
  `drop-routing.test.ts` pin the overlap case.
