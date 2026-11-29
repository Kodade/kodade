# ADR 0080: Files store editor state machine

Status: accepted
Date: 2026-11-29

## Context

`src/store/files.ts` (`createFilesStore`) owns the open file's editor state
next to the file tree, so the dirty, save, and conflict flow runs headless
against a mock `FilesIpc`. Components are thin views over it. The watcher,
tab switches, renames, and in-flight saves all race with the user's typing, and
each race once lost or falsely flagged unsaved work.

## Decision

- `editorStatus` is one of `clean` (buffer matches disk; an external change
  reloads silently), `dirty` (unsaved edits), `saving` (a write is in
  flight), or `conflict` (disk changed under unsaved edits). A conflict ends
  only through `reloadFromDisk()` or `keepMine()`. Typing under a conflict
  updates the buffer but keeps the banner.
- Saving writes atomically through Rust. A failed write keeps the buffer,
  sets `saveError`, and returns to `dirty`; disk is never truncated.
- `saveFile` snapshots the exact bytes it writes. Edits typed during the write
  keep the file dirty. Only the active text-file tab can be saved, a
  conflicted file cannot be saved blind, and a second save while one is in
  flight is skipped.
- Self-save echo: after a clean save the store remembers the bytes it wrote
  (`lastSaved`). The watcher event for that write is ignored when the fresh
  disk read matches. The record is one-shot: matching or not, it is consumed,
  so it cannot suppress a later external write of the same old bytes. Selecting
  another file, or a read failure, drops it. A save that flips into a conflict
  does not set it.
- A dirty or conflicted file that the user leaves (`selectFile`, `closeTab`) is
  stashed by path, including a file in `saving`. The tree shows a dirty dot from
  `dirtyPaths`, which mirrors the stash keys. Reselecting restores the stash and
  reconciles it against fresh disk: equal to disk is clean, drifted from the
  stashed baseline is a conflict, otherwise dirty. Saving or resolving a
  conflict clears the stash. A save that finishes for a file no longer active
  drops the stash only when it still holds exactly the bytes written; a failed
  one leaves it recoverable. Closing the last tab stashes explicitly before
  `closeEditor`.
- Closing a dirty tab never discards edits; reopening restores the buffer.
- External change to the open file (`reconcileOpenFile`): clean adopts the disk
  version; dirty or saving enters a conflict that exposes the disk version; a
  deleted file under edits becomes a conflict with `diskContent` null and the
  banner offers "Close file"; a deleted clean file closes. Paths with a pending
  rename or trash op are skipped (see ADR 0081).
- Deleted-on-disk conflict: "Reload" closes the file, and "Keep mine" makes the
  buffer dirty against an empty baseline so the next save recreates the file.
- Directories never open in the editor. `selectFile` ignores a path that
  `isKnownDir` reports as a directory, because reading one would fall through
  to the binary-file placeholder.
- Re-selecting the open file does nothing; it does not reset the buffer.
- `setBuffer` clears a stale `saveError`.

## Consequences

- The stash is closure state, not view state, and never persists.
- Every new path that leaves or closes a file has to stash before it resets
  the editor, or it will drop a dirty buffer.
