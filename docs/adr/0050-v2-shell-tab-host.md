# ADR 0050: v2 shell tab host and Editor-tab activation

Status: accepted
Date: 2026-11-29

## Context

The v2 shell (`src/components/shell/ShellV2.tsx`) shows Agents, Code, Task, and
Editor as tabs. The Code tab hosts terminals whose xterm canvases live outside
React in the session registry. Unmounting or reparenting them loses scrollback
and risks a WKWebView/WebGL crash.

## Decision

- `KeepAliveTabs` mounts a tab's content on first activation and never unmounts
  it while the tab stays in `tabs`. Switching tabs only sets inline
  `display: none` on the wrapper, the same thing the session registry does to
  background terminal hosts. `visibility: hidden` or off-screen positioning
  would keep xterm measuring a live box; `display: none` gives it a zero-size
  state its fit addon re-measures on return.
- Wrappers render in mount order, never in the caller's `tabs` order. A reorder
  would make React `insertBefore`-move a live wrapper, which detaches and
  re-inserts the xterm subtree. New tabs append at the end. Ids that left
  `tabs` are pruned so a reused id starts fresh. The mounted-id list updates in
  render so a newly activated tab mounts in the same pass.
- `KeepAliveTabs` has no dependencies and no store; callers own tab state. Tab
  buttons live in the title bar, so DOM ids pairing them with panels sit in
  `tab-ids.ts`, which the title bar imports without pulling in the shell tree.
- The sidebar is a sibling panel of the tab host, not a child, so its state and
  scroll survive tab switches and the shared separator can resize it.
- `editor-activation.ts` is pure: no React, no store instance. The files store
  bumps `openIntentCount` in the same write as the activation it belongs to, so
  intent is stated, not inferred from the shape of the write. GitHub, review,
  and browser tab actions and opening a file bump it. In-page browser
  navigation, a close activating a neighbor, the cycle shortcut, the tab strip,
  project re-seeds, and boot restore do not. The rule is not conditioned on
  `activeTab` changing: pressing GitHub while that tab is already active still
  asks to look at it. `ShellV2` subscribes once, so every path is covered and a
  classic-shell user never installs it.
- `editor.panels` in the shell layout mirrors which GitHub and review tabs are
  open and is written only. Nothing restores from it: the files store persists
  tabs per root and reopens them itself, while the flag is shell-global.
- The Task tab changes only `agentsStore.selectedRunTaskId` and
  `shellLayout.activeTab`. It never touches the active project or a files-store
  tab, so opening a task cannot hijack what the user had open elsewhere. The
  title bar's tab list always includes Task and never reads task state.
- A panel that sat in a fixed 44px rail (files pane, sidebar) is reconciled
  after the parent effect that sets its size, so leaving rail mode reasserts the
  saved split on the next frame. Only a drag (`isUserInteraction`) writes
  geometry; a width measured while the pane is a rail is not one the user chose.
  The editor effect depends on `activeTab` because the Editor tab mounts lazily
  and its group ref is null until first shown. jsdom cannot reproduce the clamp,
  so `ShellV2.test.tsx` asserts the reassert mechanism itself.

## Consequences

- Every tab's content stays mounted for the session, trading memory for
  terminals that never reset.
- A new auto-switch path must go through a files-store action that bumps
  `openIntentCount`; wrapping the call site in the shell does nothing.
