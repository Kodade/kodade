# ADR 0013: Filesystem writes, renames, and the project watcher

Status: accepted
Date: 2026-11-29

## Context

`fs.rs` backs the file tree and editor. `config.rs` reuses its write
primitives. Platform differences and races drive most of the code.

## Decision

- `fs.rs` stays thin: product logic (tree shape, lazy expansion, refresh
  policy) lives in the TypeScript store. Change events go through a
  caller-supplied sink so the watcher has no Tauri dependency and tests can
  drive it. `DirEntry` serializes camelCase because the frontend reads
  `isDir`; without the rename every directory looked like a file.
- `list_dir` reports a symlink to a directory as a directory
  (`file_type()` does not follow symlinks; `path().is_dir()` does).
- `read_file` stats first and reads through a capped reader, so a file that
  grows or is swapped after the stat never pulls more than the cap into
  memory. Viewer documents go to the confined URI handler without loading
  bytes through IPC.
- `write_file` is atomic and durable: canonicalize first (so a symlink target
  is updated and the link stays; a rename cannot cross filesystems or replace
  the link), write a unique `create_new` (O_EXCL) temp file in the referent's
  directory so a precreated symlink at a predictable temp path is never
  followed, copy the original permission bits, fsync, then rename. An existing
  non-writable target fails up front, because a Unix rename over a read-only
  file succeeds when the directory is writable. The directory fsync is best
  effort: some platforms refuse it and the write already succeeded. Temp names
  carry a sequence number so concurrent writers never collide.
- Windows replace uses `ReplaceFileW` for an existing target and `MoveFileExW`
  for a first save. Error 1177 means the original moved to the backup name
  without the replacement landing, so it is restored. 1176 with a backup name,
  1175, and unexpected errors retain the original names, and every artifact is
  preserved instead of attempting a restore that could move the wrong file.
- `rename` checks the source with `symlink_metadata` so a dangling symlink can
  still be renamed or trashed. A no-clobber rename is kernel-enforced per
  platform: `renamex_np(RENAME_EXCL)` on macOS, the Linux equivalent, and
  `MoveFileExW` without `REPLACE_EXISTING` on Windows, with no `exists()`
  TOCTOU window. It fails closed when the kernel or filesystem cannot give an
  atomic no-replace. A case-only rename (`Foo.txt` to `foo.txt`) uses a plain
  rename, since on a case-insensitive volume both names are one inode and a
  no-replace rename would fail with EEXIST.
- The `unsafe` `renamex_np` call and its Linux counterpart in `fs.rs`
  (`rename_no_replace`) are sound because both C strings are NUL-terminated and
  outlive the syscall.
- Trash uses the `trash` crate so "delete" is undoable on every platform.
- The watcher drops the notify watcher first on shutdown, which disconnects the
  event channel so the debounce thread exits even under a continuous event
  flood and `join` never hangs. Events under an ignored directory below the
  watched root are skipped; ancestors above the root do not count, so a project
  inside a directory named `build` still gets events. A path outside the root
  is delivered rather than starving the tree. The root is canonicalized
  because FSEvents reports canonical paths, and on Windows the longest existing
  ancestor is canonicalized and the deleted suffix re-attached so verbatim
  prefixes compare equal. The watcher must not drop paths the Files pane hides:
  KödWork needs generated output, and its bounded snapshot decides what is
  previewable.
- `commands.rs::fs_write_file` returns a clear error string so the editor can
  show it without ever truncating the existing file.

## Consequences

- Known gaps are tracked as issues: the hard-coded ignored-directory list
  (#156), ACLs and xattrs lost on editor saves (#157), and the write and
  read-only guard duplicated between `fs.rs` and `config.rs` (#159).
