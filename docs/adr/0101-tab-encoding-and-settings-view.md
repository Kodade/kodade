# ADR 0101: Persisted tab encoding, tab labels, and the settings view

Status: accepted
Date: 2026-11-29

## Context

Open tabs are saved in the projects document as a `string[]`. Surfaces have
since been added, moved, or retired, and old documents still carry the
encodings. Settings is a view, not a tab.

## Decision

**Encoding** (`src/store/tabs.ts`, `encodeTab` / `decodeTab`).

- Persisted tabs stay a `string[]`. A legacy file path decodes unchanged;
  other kinds use reserved prefixes (`github:`, `browser:`, `review:`,
  `remote-preview:`, `kodwork:`). Old documents stay valid migration input and
  there is room for new kinds.
- `review:` is one tab per project. Scope (worktree, later branch or PR) lives
  in the review store, not in the tab, and the scope picker switches content in
  place. Only the bare `review:` form decodes; any suffix is corrupt and is
  dropped rather than guessed.
- Remote tab bodies are `<host>\0<path>`, matching `remoteTargetKey`. Neither
  part can contain NUL: the host allowlist in the SSH command module rejects
  control characters, and remote paths come from a find probe that does not emit
  NUL inside a path, so the split is unambiguous. A missing separator or an
  empty side is corrupt and dropped.
- `kodwork:<taskId>` carries a UUID, never user text. The prefix is reserved
  even in public builds, where `decode` drops it because the release manifest
  omits the feature. A bare prefix is dropped too.
- `browser:` tabs are dropped in builds without the browser feature (it is
  archived). The rest of the document still restores.
- `harness:` and `memory:` are dropped on decode: KödHarness and KödMem moved
  from workspace tabs into Settings, and an old layout must not reopen a
  retired surface.
- `remote-files:` is dropped on decode: the remote tree moved from an editor
  tab to the far-right files pane, and upgrading must not reopen the duplicate
  center-pane browser from the 1.4.8 field report.
- Corrupt or hand-edited values decode to null, never to a guess.

**Labels** (`src/store/tab-labels.ts`). Labels are pure and deterministic: the
basename when unique, or the basename plus ` — <parent>` when two open tabs
share a basename, in input order. Fixed-kind tabs show one stable label. The
review tab is one per project, so one constant is enough. KödWork tabs use a
fallback label until the task title loads.

**Settings view** (`src/store/settingsView.ts`). Which settings section is
showing is deliberately not persisted. Opening settings is a transient view
change and must never touch the saved projects document or the pane layout.
`null` means the workspace.

## Consequences

- Adding a tab kind means a new reserved prefix and a decode rule that drops
  it when the surface is unavailable.
- Retiring a surface means keeping a decode rule that returns null.
