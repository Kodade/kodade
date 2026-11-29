# ADR 0116: A workspace opens in one terminal pane

Status: accepted
Date: 2026-11-29

## Context

`TerminalPane` lets a user split a workspace's terminals into a tree of panes.
The tree lives in component state. Selecting another workspace, or the same one
again, rebuilds it from the active terminal, so a workspace always opens in a
single pane. Its other shells keep running in the registry.

## Decision

- One pane per workspace on selection is the intended behavior. Split layouts
  are not persisted per workspace.
- The other shells stay open and are reachable by splitting again or by
  selecting them. Selection never closes a terminal.
- A split tree is a view the user rebuilds in a click. Persisting it would add
  a stored shape to migrate and prune for every closed shell.

## Consequences

- No layout field is added to the persisted app document.
- `TerminalPane.test.tsx` splits a workspace, selects another, reselects the
  first, and asserts one visible pane, no closed terminals, and both shells
  still in the store.
