# ADR 0051: v2 shell layout persistence

Status: accepted
Date: 2026-11-29

## Context

`src/components/shell/shell-layout.ts` holds the persisted layout of the v2
tabbed shell. Users arrive with a v1 four-pane layout, a half-written file, or a
hand-edited one, and the shell must always start.

## Decision

- The module is pure data and math: no React, no store imports.
- `version` is a literal. Migration keys off it, never off whether a document
  happens to have the fields we want, so a future v3 can tell a real v2
  document from a damaged or foreign one.
- `migrateShellLayout` never throws and falls back per field. One bad number
  from a hand-edited or partially written document costs that preference, not
  the whole remembered shell. A fully valid v2 document takes a fast path.
- `expanded` is never restored: booting into a full-app pane with the rest of
  the shell hidden is a trap. It stays in the type as runtime state and always
  loads as `null`.
- A v1 layout is recognized in both encodings (the `sizesToLayout` map, which
  has no `version` key, and the persisted `[sidebar, terminal, files, editor]`
  array) and only accepted when it passes `isPaneSizes`, exported from
  `src/components/layout.ts` and shared with the projects store. Sidebar width carries over. v1 stores files window-relative and
  v2 stores it relative to the editor area, so it is converted to a ratio.
  `chatPct` has no v1 analog and starts at the default.
- A pane the user collapsed in v1 (zero, or below the v2 floor) restores its
  default instead of clamping to the floor, so a saved zero never strands a
  pane off-screen. Oversized values still clamp, and slightly overshot drags
  keep the user's intent. Non-numbers and NaN take the default.
- The split bounds are exported so panes that write geometry clamp to exactly
  what load enforces. The defaults are clamped as well, so a future edit to the
  v1 default sizes cannot emit an out-of-contract default.
- The `task` tab is its own top-level destination, independent of Agents and
  Code. See ADR 0050.

## Consequences

- The v1 default sizes and the pane-size check have one definition in
  `src/components/layout.ts`; the v2 migration imports both.
- The layout has no `editor.panels` field. A persisted document that still
  carries one loads and the field is dropped.
