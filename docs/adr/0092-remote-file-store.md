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
  The preview cap is the injectable `previewByteCap` dep so tests can use a
  small one. A preview is cut at the cap in UTF-8 bytes, backed off to a
  character boundary.
  Refresh re-lists from scratch; there is no incremental diffing in the
  read-only scope.
- Exit status 127 from the probe means a non-POSIX login shell (cmd.exe or
  PowerShell reports "command not found") or a host without `find`, `tr`, or
  `head`. It is the `unsupported` state, so the UI shows the honest
  "unsupported remote" copy rather than a generic error.
- Preview keys are `${host}\0${absolute path}`, not `remoteTargetKey`. A remote
  absolute path is unique per host, and the `remote-preview` tab in
  `src/store/tabs.ts` carries only host and path, so closing and reopening a
  tab never needs the root path.
- Argv construction (probe shape, quoting, caps in the command) lives only in
  `src/ssh/command.ts`, the audited choke point. The preview command requests
  cap+1 bytes so the response length alone reveals truncation.
- A preview is text only. A NUL byte marks a file binary. `ssh_exec` decodes
  stdout itself and sets `stdoutLossy` when the bytes were not valid UTF-8, and
  the store shows that file as binary too, so a Latin-1 or binary file never
  renders as replacement characters. A multi-byte character cut off by the cap
  at the very end is dropped, not counted as invalid. Moving raw bytes over the
  IPC (base64 or a byte array) would only matter for a hex viewer, which the
  read-only scope does not have.

## Consequences

- Any new remote call needs a generation guard on its key.
- The tree and preview are read-only.
