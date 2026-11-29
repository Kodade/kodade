# ADR 0092: Remote file tree and preview store

Status: accepted
Date: 2026-11-29

## Context

`src/store/remoteFiles.ts` lists and previews files on a pinned KödSSH target
through the injected `SshIpc`, in the same dependency-injected shape as
`src/store/ssh.ts`.

## Decision

- Two kinds of state: listings (one capped, depth-bounded `find` probe per
  target) and previews (one capped `head -c` read per file). Every remote call
  has a visible pending and failed state.
- Each key has a monotonic generation. A stale in-flight probe cannot overwrite
  a newer refresh or navigation, and `clearListing` and `clearPreview` bump the
  generation so a late result cannot resurrect a cleared entry. This mirrors
  `detectTarget` in `ssh.ts`.
- Limits are depth 4 and 2,000 entries for the tree, and 256 KiB for a preview.
  Refresh re-lists from scratch; there is no incremental diffing in the
  read-only scope.
- Exit status 127 from the probe means a non-POSIX login shell (cmd.exe or
  PowerShell reports "command not found"). It is the `unsupported` state, so
  the UI shows the honest "unsupported remote" copy rather than a generic
  error. A host with `sh` but no `find` is not detected; see issue #132.
- Preview keys are `${host}\0${absolute path}`, not `remoteTargetKey`. A remote
  absolute path is unique per host, and the `remote-preview` tab in
  `src/store/tabs.ts` carries only host and path, so closing and reopening a
  tab never needs the root path.
- Argv construction (probe shape, quoting, caps in the command) lives only in
  `src/ssh/command.ts`, the audited choke point. The preview command requests
  cap+1 bytes so the response length alone reveals truncation.
- A NUL byte in the first chunk marks a file binary. NUL is valid UTF-8, so the
  lossy decode in Rust keeps it. Other non-UTF-8 bytes are mangled by the
  String-based exec transport; see issue #133.

## Consequences

- Any new remote call needs a generation guard on its key.
- The tree and preview are read-only.
