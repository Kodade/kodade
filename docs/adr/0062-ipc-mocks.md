# ADR 0062: IPC mocks mirror native behavior

Status: accepted
Date: 2026-11-29

## Context

Store and component tests run against the in-memory mocks in `src/ipc/mock.ts`
instead of Tauri. A mock that is more forgiving than Rust hides races.

## Decision

- Mocks record every call and offer deferred variants (`resolveSpawn`,
  `resolveRead`, `resolveWrite`, `resolveRename`, `resolveTrash`, delayed ssh
  exec) so a test can race a project switch, watcher event, or re-detect
  against an in-flight call.
- `MockFilesIpc` write follows the atomic Rust write: success updates what a
  later read returns, and any failure, immediate or deferred, leaves the
  "disk" untouched and never truncated. A removed file also starts rejecting
  reads so deleted-on-disk reconciliation fires. Listings keep Rust's order:
  directories first, then name.
- `MockGitIpc` matches the longest argv prefix, so a test can key on
  `diff --numstat` or bare `diff`. An unscripted key returns empty stdout, the
  clean-repo state. Nothing is parsed in the mock, like Rust.
- `MockConfigIpc` treats an unscanned path as `missing` (normal, no artifacts)
  and an unscripted read as a missing-file rejection. Rename applies to the
  in-memory tree so a rescan reflects it, and `env` defaults to a plausible
  macOS home.
- `MockSshIpc` treats an unscripted path or dir as null, the "not there"
  state, and an unmatched exec as exit 127 with empty stdout, "not installed on
  the remote". Exec is keyed by a substring such as the bare bin name, which
  survives POSIX quoting.
- Agent mocks deliver raw stdout lines as Rust would and parse no dialect.
  Voice mock events are delivered synchronously so feature tests stay
  deterministic.

## Consequences

- When Rust behavior changes, the matching mock changes in the same change.
