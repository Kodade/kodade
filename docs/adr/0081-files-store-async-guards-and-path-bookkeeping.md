# ADR 0081: Files store async guards and path bookkeeping

Status: accepted
Date: 2026-11-29

## Context

The files store in `src/store/files.ts` awaits IPC in many places while the
user switches projects, renames, trashes, and restores tabs. Each await is a
chance for a stale step to overwrite newer state.

## Decision

- Root generation: `setRoot` bumps the monotonic `rootGen`. A separate `selectionGen` guards file reads the same way, so a newer selection supersedes an in-flight read. Every async step
  (`setRoot`, `toggleDir`, relists, `restoreTabs`) captures it and bails if it
  moved. Overlapping switches converge on the newest root's watcher and tree,
  and a stale listing cannot resurrect entries. `restoreTabs` also bails when
  the live tab list diverged from the snapshot it started with, so the user's
  tab activity wins over a restore. `setRoot` snapshots the outgoing editor
  before any async watcher work.
- Pending ops: a rename or trash registers the old path in `pendingOps`
  before the IPC call and clears it in `finally`. `reconcileOpenFile` skips a
  missing file under a pending path, matched component-wise, so a watcher
  race cannot close or false-flag the editor. The op's own completion
  (`followRename`, trash reconcile) owns the bookkeeping.
- Edit session token: `beginCreate` and `beginRename` bump a token and
  `commitEdit` captures it. A blur-commit from an earlier row no-ops once a
  newer edit started, and a stale commit that succeeded on disk does not touch
  the newer edit's UI.
- Rename remaps all dirty bookkeeping, not only the open file: stash keys, the
  selection, `lastSaved`, the in-flight save path, and open tabs, for `from`
  and every descendant. `remapPath` is component-aware, so `/a/b` never
  matches `/a/bee`. An in-flight save writes to the original path but
  reconciles against the remapped one, so it cannot strand in `saving`.
- Trash cleanup removes stash and `dirtyPaths` entries and closes background
  tabs under the trashed path. The open file is excluded and follows the
  deleted-on-disk flow of ADR 0080.
- Name validation rejects empty names, separators, and collisions against the
  loaded listing; a rename to the same name is not a collision. On Windows the
  raw draft is validated before trimming, so trailing spaces are rejected
  rather than silently changed.
- Restored tab paths are persisted data. They are lexically normalized before
  admission under the active root; the native handler stays the final
  canonical and symlink authority.
- Tab ownership: local projects key tabs by native root; remote projects key
  them by their synthetic project id with `rootPath` null. Browser tabs close
  through `onBrowserTabClosed` for every close, active or not, so the native
  child is always torn down. Without the embedded browser in the release
  manifest, browser actions fail closed before touching state.
- Open intent: `openIntentCount` rises only on a deliberate open (GitHub,
  review, or browser tab, or opening a file), in the same `set` as the
  activation. `activateTab` suppresses it for housekeeping (tab strip,
  close-neighbor, cycle, restore), so the v2 shell's editor auto-switch is
  not fooled. Suppression holds across `selectFile` because its activation
  write precedes the first await.
- `dropTabsForRoot` clears a root's tab entry but fires no `onTabsChanged`; the
  projects store drops that project's persisted tabs in `removeProject`.
- Tab metadata hooks pass native paths only. The app adapter converts them to
  workspace-relative paths, and file contents never leave the store.

## Consequences

- Any new async step in the store must capture the generation and re-check
  it after each await.
- Any new op that moves or deletes paths must register in `pendingOps` and
  remap or clean stash, tabs, and `lastSaved`.
