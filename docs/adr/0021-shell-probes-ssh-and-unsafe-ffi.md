# ADR 0021: Shell probes, SSH access, and unsafe FFI

Status: accepted
Date: 2026-11-29

## Context

`src-tauri/src/shell.rs` and `src-tauri/src/ssh.rs` run user-visible commands
through the user's real environment. Both need to resolve executables the way
the user's terminal does, and neither may let caller text become shell syntax.

## Decision

`ShellEnvironment` in `shell.rs` is the single source of truth for shell
selection, profile-aware invocation, home-directory fallback, display names,
and safe executable lookup.

- Linux falls back through the passwd entry, `bash`, and `sh`. macOS keeps
  `zsh`. Windows prefers modern PowerShell, then Windows PowerShell, then
  `ComSpec`/`cmd.exe`. The passwd lookup uses NSS for the effective user so
  directory services work.
- Explicit construction exists for deterministic integration tests and for
  callers that already chose a shell in settings.
- Interactive PTY arguments let PowerShell load the user's profile (`-NoLogo`
  only removes the banner); `cmd` gets no flags so its prompt and AutoRun stay
  the user's own. Bounded probes use `-NonInteractive` so a profile cannot stop
  to ask for input, and `cmd` uses `/D` (no registry AutoRun) and `/S` (one
  predictable `/C` parsing mode).
- Probe command text is fixed and bounded. Callers supply only a bare binary
  name accepted by `is_safe_bin`; the provider name is positional data, never
  part of the command text.
- Output parsing reads only the final three NUL delimiters the fixed command
  emits (executable, `PATH`, terminator), because profile output may precede
  them. Fish puts all arguments in `$argv`; POSIX shells assign the first to
  `$0`, so they get a fixed label before the binary.
- On Windows the existing PowerShell/cmd lookup and child environment stay in
  place. The packaged-app `PATH` mismatch that headless provider probes fix is
  POSIX-only. Both `.cmd` and `.exe` launchers stay supported even under a
  hand-edited `PATHEXT` that omits one, because npm agent CLIs install `.cmd`
  shims.

`ssh.rs` (KödSSH) locates `ssh` through the same login-shell mechanism and
provides read-only, confined access to `~/.ssh`. Rust never parses ssh config;
TypeScript owns `Host` and `Include` resolution and glob matching.

- `ssh -V` is probed separately from `detect_version` because OpenSSH prints
  its version to stderr and some builds exit non-zero, so the probe captures
  both streams and never gates on exit status.
- `ssh_exec` runs `ssh -o BatchMode=yes <host> -- <argv…>` with discrete
  process arguments and never builds a local shell string, so there is no local
  injection surface; remote quoting lives in `src/ssh/command.ts`. The host
  must pass a conservative allowlist mirroring `validateAlias` there (leading
  alphanumeric so `-` cannot be read as a flag, then `[A-Za-z0-9._@:-]`). The
  allowlist runs before `ssh` is resolved. The child gets its own process group
  so a timeout kill reaches the whole tree. Reader threads drain each stream
  fully so the child never blocks on a full pipe, but keep only the first
  `EXEC_OUTPUT_CAP` bytes and flag truncation. The cap is larger than the
  version probe's because directory listings can be sizeable.
- `read_config` and `list_dir` follow OpenSSH's `Include` conventions: `None`
  is the default location, `~/…` expands against home, a bare relative path
  resolves against `~/.ssh`, and an absolute path is accepted only if it
  resolves inside `~/.ssh`. A missing target is `Ok(None)` ("no config yet" is a
  normal state); an escape (traversal, symlink, unrelated absolute path) is a
  typed error, mirroring `pathguard.rs`. `symlink_metadata` is used so a
  dangling symlink still goes through the containment check instead of reading
  as missing. Listing follows symlinks to files, skips subdirectories, and is
  non-recursive.

## Consequences

- Unsafe blocks in `shell.rs` for `getpwuid_r` rely on these facts: the entry
  and buffer are writable for the call, strings are copied out before either
  allocation drops, a zero return with a non-null result means the entry is
  fully initialized, and `pw_shell` is non-null and NUL-terminated inside the
  buffer that outlives the borrow.
- Anything new that shells out must go through `ShellEnvironment` and
  `is_safe_bin`, never through string interpolation.
- Windows `ssh_exec` has no automated test; see issue 139.
