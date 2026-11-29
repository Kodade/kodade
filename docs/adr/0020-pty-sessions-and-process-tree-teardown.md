# ADR 0020: PTY sessions and process-tree teardown

Status: accepted
Date: 2026-11-29

## Context

`src-tauri/src/pty.rs` and `src-tauri/src/process_tree.rs` own every shell the
app starts. Closing a terminal, quitting the app, and a shell that disowns its
children must never leave orphans, never hang the UI, and never signal the
wrong process. This ADR keeps the reasons that used to sit in comments there.

## Decision

Product logic stays in TypeScript. `PtyManager` only spawns login shells, pumps
bytes, resizes, and reaps them. Output and exit go out through caller-supplied
closures, so the manager has no Tauri dependency and real-PTY tests can drive
it.

Session lifecycle in `PtyManager`:

- Ids are single-use while a session exists. `spawn` holds the session-map lock
  across create and insert so two spawns cannot race one id. Everything under
  that lock is quick; writes never take it.
- Each spawn gets a token. The waiter thread removes only the session carrying
  its own token, so a stale waiter can never remove a newer session that reused
  the id.
- The child lives in the waiter thread, which blocks on `wait()`. Teardown goes
  through the pid (process group) or the portable killer, so killing never
  touches that thread.
- The writer sits behind its own lock. A blocking write (a big paste into a
  stopped process) cannot freeze resize, kill, or shutdown.
- After the child exits, the waiter waits a bounded time for the reader to
  drain. In the normal case the reader hits EOF as the child dies, so buffered
  output never trails the exit event. A disowned process that keeps the PTY
  slave open would otherwise block the exit event forever, so after the
  deadline the exit is emitted and the session cleaned up anyway.
- Once the child is live, any setup failure must kill and reap it, or a failed
  spawn leaves an orphaned shell.
- The structured spawn record is printed only after the shell is registered in
  the process tree and as a live session. Windows release-candidate automation
  correlates the retained pid and creation time with it, which avoids matching
  a reused pid or a provider probe.
- `kill_all` runs on app exit. Its grace period is synchronous because helper
  threads die with the process. It is idempotent: `ExitRequested` is the
  primary path, `Exit` is the safety net, and agent (KödChat) runs are
  cancelled alongside because a headless agent must not outlive its window.

Unix teardown signals the process group (`-pid`, since the PTY child is a
session leader) with SIGHUP and SIGTERM, then a helper thread sends SIGKILL
after a short grace if the same token is still in the map. `ESRCH` only means
the group already exited. A pid that cannot name one group is refused
(`group_signal_target` in `process_tree.rs`): 0 and 1 negate to the caller's
own group and to "every process", and pids above `i32::MAX` wrap to a
positive single-process target.

Windows teardown (`process_tree.rs`): `portable-pty` exposes a ConPTY child
only after `CreateProcess` and cannot pass a job list at creation, so a
per-session Job Object has a small assignment race. A process-wide root Job
Object, created before any Ködade child spawns and set to kill on close,
closes that gap: children inherit it, and app exit cleans up. Per-session jobs
add targeted teardown and their assignment is best effort because the root job
already covers a fast-exiting or unassignable child. On close, the session
first snapshots the parent chain and keeps identity-bound process handles (pid
plus creation time), stops the shell, then terminates the recorded descendants
deepest first. It re-enumerates from the retained root identity until a full
pass after the stop sees no validated descendants. Parent-pid ancestry only
selects candidates; no handle is acted on until every edge passes
creation-time validation, and a pid is never reopened after the snapshot.

Foreground process name (`PtyManager::foreground`): on Unix, the master's
`process_group_leader()` is `tcgetpgrp`, which names the foreground group; the
leader's name is resolved with `proc_pidpath` on macOS and `/proc/<pid>/comm`
elsewhere. If the leader has exited while other group members run on, macOS
lists the group's members with `proc_listpids` (bounded to 64 pids) and names
the first live one other than the leader; `0` entries are padding. Other Unix
scans `/proc/<pid>/stat` for processes whose process group (the third field
after the parenthesised command name, which may itself contain spaces or `)`)
matches, and names the first one other than the leader. ConPTY has
no foreground-group API and descendant depth is not foreground ownership, so
Windows reports the selected shell instead of a guess.

## Consequences

- Tests in `src-tauri/tests/pty.rs` and `pty_windows.rs` assert these
  guarantees: single-use ids, no output after exit, bounded drain, `kill_all`
  with no live sessions, and the orphaned-leader case on every Unix.
- The Windows root job and the debug-only failure-injection seam in
  `process_tree.rs` are Windows-only behavior; the stale-parent-edge tests
  prove that a forged edge is rejected instead of killing an unrelated handle.
- A Job Object handle is an owned kernel handle that Windows lets move between
  threads, and the handle APIs used are thread-safe. This is the invariant
  behind the `Send` and `Sync` impls in `process_tree.rs`.
- The `kill` calls are `unsafe` only because they are FFI. They take scalar
  arguments, dereference nothing, and receive a validated negative group id.
- `proc_pidpath` and `proc_listpids` write into caller-owned buffers sized for
  the call (`PROC_PIDPATHINFO_MAXSIZE`, a fixed pid array), so they carry no
  lifetime or aliasing hazard.
