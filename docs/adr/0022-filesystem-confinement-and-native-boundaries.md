# ADR 0022: Filesystem confinement, atomic persistence, and native boundaries

Status: accepted
Date: 2026-11-29

## Context

Rust owns the filesystem and platform edges of Ködade, and TypeScript owns the
product. The comments in `pathguard.rs`, `storage.rs`, `kodwork.rs`,
`license.rs`, `lib.rs`, and the filesystem tests recorded where that line
sits and what each guard protects.

## Decision

Path confinement (`pathguard.rs`):

- Mutations resolve the parent of the target and keep the literal final
  component. That confines creates, blocks escapes through a directory
  symlink, and preserves rename and trash semantics for a symlink itself.
- Document and directory reads resolve the whole target, so a symlink cannot
  expose data outside the project. The project root is a valid list target
  (`list_dir({path:"."})`) but never a mutation target: `starts_with` is true
  for `root == resolved`, so that exact case is rejected explicitly.
- A residual `..` in a resolved path is rejected as a second check after
  canonicalization.

Atomic documents (`storage.rs`): Rust moves bytes and never interprets the
schema, which TypeScript owns. There is one main document (`kodade.json`) and
named side documents (KödChat transcripts at `chats/<threadId>.json`) that are
too large and private for the main one. Named documents are confined to the app
data dir by a strict validator: a short relative `.json` path of safe
characters with at most one subdirectory, rejecting absolute paths, `..`, `.`,
backslashes, and drive letters. Writes use a unique temp file in the same
directory, fsync it, rename over the real file, and then fsync the directory
on a best-effort basis, because some platforms refuse to sync directories and
the data write has already succeeded. A failure never leaves a partial
document. Reading a missing document returns `None`, and deleting one
that is already gone succeeds, so deleting a thread that was never saved cannot
fail the caller.

Editor writes (`fs.rs`, asserted in `src-tauri/tests/fs.rs`): saves keep the
original file's exec bits and write through a symlink instead of replacing it.
Temp names are `.kodade.tmp.<pid>.<seq>` created with `create_new`, so a
planted file or symlink at a predictable name is skipped, never followed or
truncated. Rename refuses to replace an existing target using a no-replace
primitive (`renamex_np` on macOS) with no `exists()`-then-rename window. A
case-only rename uses a plain rename because on case-insensitive APFS the two
names are the same inode. The watcher applies its ignore list to components
inside the root only, so a project living at `.../build/myproj` is not
event-dead. Fields sent to the frontend are camelCase (`isDir`); snake_case
silently breaks the file tree.

KödWork snapshots (`kodwork.rs`): Rust captures a bounded folder baseline,
reports byte changes, and performs a verified reversible restore for non-git
work. Risk ranking, prompts, and task state stay in TypeScript. Snapshots
reuse the existing backup naming convention but live outside the user's task
folder. The run's watcher is the app's recursive watcher for the exact run
window; the final bounded scan is authoritative because it also catches
short-lived and coalesced events, and the watcher handle ties ownership and
teardown to the task instead of the active file-tree project.

License token (`license.rs`): Rust does not inspect tiers or features. It
mirrors the already verified token string into app data so the TypeScript CLI
can run the same offline verifier outside the webview.

App startup (`lib.rs`): boot work in Rust stays trivial (two in-memory
managers; provider detection and filesystem work are lazy and driven by
frontend commands), and the `Instant` taken at spawn lets release builds log
core-ready time. Updater config (endpoint and public key) lives only in the
public flavor's config layer, and relaunch after an update needs
`tauri-plugin-process`. The browser readiness state is always managed so
browser commands fail closed with a message. The embedded browser is archived
(#62): a runtime `cfg!(feature = "development-features")` keeps the bridge
compiled and revivable while ordinary builds never listen for browser
automation, and a bridge start failure leaves the rest of Ködade usable.

## Consequences

- Tests in `src-tauri/tests/storage.rs`, `fs.rs`, and `pathguard.rs` cover
  these cases and use canonicalized temp dirs (macOS `/tmp` is
  `/private/tmp`).
- Trash tests are `#[ignore]` because sandboxed CI lacks an OS trash backend;
  run them locally with `cargo test -- --ignored`.
