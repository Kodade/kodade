# ADR 0042: Code tab and pane layout

Status: accepted
Date: 2026-11-29

## Context

The Code tab shows chat and terminal side by side, and `src/components/layout.ts`
persists the pane sizes. Both depend on xterm and `react-resizable-panels`
behavior that is easy to break.

## Decision

Code tab (`src/components/shell/CodeTab.tsx`):

- Both windows are always mounted. Hiding one, or expanding the other, changes
  only CSS and panel sizes, never the React tree. The terminal hosts xterm
  canvases owned by the session registry. Unmounting or reparenting them loses
  scrollback and risks a WKWebView/WebGL crash, the same invariant
  `KeepAliveTabs` protects. A hidden window is `display: none` on its wrapper
  and sized to zero, so its subtree keeps its element identity and place in the
  document.
- "Expand to full" covers the tab content area only. The sidebar and title bar
  stay, so there is always a way back.
- Split bounds match `SPLIT_MIN` and `SPLIT_MAX` in shell-layout, so a persisted
  10% renders honestly. The tab mounts lazily, so the saved split is correct on
  the first frame and mount-time geometry is applied once.
- Sizes are reasserted when a window is hidden, shown, or expanded, keyed on
  visibility alone. Re-applying the debounced `chatPct` on every drag frame
  would fight the user, so the saved split is read from the store at that
  moment.
- The reassert repeats on the next frame. `react-resizable-panels` re-registers
  an un-hidden panel's constraints in a layout effect after the parent effect,
  so the first `setLayout` is clamped by the stale `maxSize: 0` and would strand
  the restored window at its minimum. `App.tsx` documents the same hazard for
  its rails.
- Returning to the tab puts the caret back in the terminal by bumping a nonce
  that re-runs `TerminalPane`'s registry sync. Sizing self-heals through
  xterm's own `ResizeObserver`. Focus is never moved on first run or while the
  terminal is hidden, because KödChat is the primary surface.
- Only user drags write geometry. Programmatic `setLayout` reports
  `isUserInteraction = false`, and a split with a hidden window is not a width
  the user chose. Written values are clamped to the same bounds as on load, so
  a reload returns what was written.
- The Code tab owns a terminal window, so KödChat's own split is suppressed
  there. See ADR 0040. Window controls float over each pane's 38px header row
  instead of adding a second strip.

Layout (`src/components/layout.ts`):

- The resize library consumes layout object values in insertion order, so key
  order must match the rendered panel order.
- Persisted v1 documents predate the visual editor and files swap. Their array
  order stays stable and is translated at the map boundary, so existing users
  keep the width that belonged to each pane.
- A foreign or older document with a missing or wrong-length array falls back
  to defaults rather than wedging the UI. A panel missing from a layout map
  falls back to its default, so the saved array always has the right length.
- Rail sizing is temporary. Only a user resize with the full sidebar and an
  expanded files pane becomes a project's remembered layout; the fixed 44px rail
  width is never recorded.
- A panel dragged to zero is restored to its default share on expansion, and
  the other panes shrink proportionally so the total stays 100.
- `Pane` receives titles already cased by the caller (lowercase Ködade chrome,
  real filenames keep their case), so it applies no `text-transform`.

## Consequences

- A change that conditionally renders either Code tab window, or moves its
  wrapper, breaks xterm and needs the CodeTab tests to pass.
- The next-frame reassert can be removed only after the library applies
  constraints before the parent effect runs.
