# ADR 0061: IPC contract between the frontend and Rust

Status: accepted
Date: 2026-11-29

## Context

Ködade keeps Rust thin: PTY, filesystem, process, and platform integration live
there, and product logic lives in TypeScript. The IPC surface is where that
split is enforced, and several of its rules are invisible in the type
signatures.

## Decision

- `src/ipc/contract.ts` holds the one typed contract. Nothing outside
  `src/ipc/` calls Tauri `invoke` or `listen`; `src/ipc/tauri.ts` is the only
  file that imports `@tauri-apps/api` and plugins, and everything else goes
  through the interfaces so mocks implementing the same shapes can replace it.
  `src/ipc/transport.ts` groups them for feature code.
- Command and event names must match the `#[tauri::command]` function names and
  `EVENT_*` constants in Rust. Tauri v2 maps snake_case Rust parameters to
  camelCase JS keys, so a `Channel` argument must be named after the engine's
  `on_event` or `on_progress` parameter or the command has no event sink.
  `timeoutMs` maps to `timeout_ms` the same way.
- Rust moves bytes and enforces confinement; TypeScript parses. Rust never
  parses config artifacts, ssh config, git output, agent stdout, or
  `--version` output, and never reads the contents of side documents.
- Sessions and runs use caller-chosen ids. `spawn` and the agent `start`
  reject ids that are already live. Native process liveness is authoritative:
  the live-run list survives a webview reload so KödChat can reclaim a running
  provider turn.
- Headless agent runs (`AgentIpc`) stay separate from `PtyIpc`. A chat turn is a
  bounded structured-stream process, and mixing it with the terminal would
  push dialect knowledge into the PTY path. Rust resolves `bin` through the
  login shell so the CLI uses the user's own credentials; stdin is written
  once and closed unless `stdin` is omitted.
- Storage persists the main document (`kodade.json`) plus named side documents
  (`chats/<threadId>.json`, `kodwork/<taskId>.json`) that are too large and too
  private for the main one and load lazily. Rust validates the name so it
  cannot escape the app data directory.
- Config access is guarded. `projectRoot` rides on every call so `configguard`
  adds it to the per-call allowlist next to the home-based roots. Writes
  reject with a clear error string and cannot escape the guard.
  - `config_rename` only adds or strips `.disabled` and acts on the link entry,
    never through a symlink.
  - `config_write` is atomic with optimistic concurrency: a mismatched
    `expectedHash` rejects and prior bytes are backed up first.
  - Rollback removal deletes only a file whose current hash matches the bytes
    Ködade wrote. Restore refuses a `backupPath` that is not a `.kodade-bak`
    sibling.
  - Skill directory hashing rejects symlinks anywhere below the root. An
    externally managed skill symlink is hashed without returning or mutating
    its target.
  - Directory writes create (`expectedFiles` null) or replace (exact old
    snapshot) atomically. Uninstall keeps a reversible backup; rollback of a
    just-installed tree discards it.
  - Pack files are UTF-8 text with SHA-256 hashes over those exact bytes, and
    ownership and update decisions stay in TypeScript.
- `ConfigEnv` is a getter for the login shell's real home and the platform,
  narrowed to `"mac" | "windows"`. `appDataRoaming` and `appDataLocal` are null
  off Windows.
- The git surface is read-only: Rust validates argv against a fixed allowlist
  (status, diff, log, rev-parse, merge-base, branch and worktree list) and
  runs git directly. There is no stage, commit, checkout, or push shape. The
  `gh` surface validates argv and runs from the active project.
- File mutations (rename, trash, create) carry the project `root` and Rust
  confines the canonicalized target to it; read paths are not confined. Trash
  is recoverable.
- The SSH surface locates `ssh` the way `detect_provider` does and reads only
  files under `~/.ssh`. A missing file is a normal "no hosts yet" state and
  resolves null. `ssh_exec` runs argv as discrete process args with no local
  shell, enforces the host allowlist, and rejects on timeout or invalid host;
  `status` is null when the local ssh was signal-killed. Glob matching of
  `Include` lives in TypeScript.
- Voice models live under `appDataDir()/models` unless the expert `modelsDir`
  override is set; the frozen voice command surface has no delete command, so
  the real adapter reuses the path-confined trash operation.
- Drag-drop positions are logical points on macOS and physical pixels on
  Windows; components convert only non-macOS positions before CSS hit-testing.
- KödLocal's control plane stays native (daemon and verified files) while the
  app and CLI use loopback HTTP for model data and generation, so the
  interface has no chat method. The bundled KödMCP helper `path` is nullable
  so callers model an unavailable helper without a sentinel path.
- The archived embedded browser commands stay registered in Rust so the pane
  can be revived; only the TypeScript surface is dropped from a public build.
- Native capability flags are injectable so components can be tested against an
  unavailable platform without changing the contract.

## Consequences

- Any new native capability needs a contract entry and a mock, and its
  confinement rule belongs in Rust, not in a caller.
- Product logic added to Rust to save a round trip breaks the boundary.
