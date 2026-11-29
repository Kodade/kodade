# ADR 0010: Rust IPC boundary and process execution

Status: accepted
Date: 2026-11-29

## Context

Rust holds PTY, filesystem, process, and platform integration; product logic
lives in TypeScript (`AGENTS.md`). The deleted comments in `commands.rs`,
`exec.rs`, `git.rs`, `github.rs`, `agent.rs`, `detect.rs`, `desktop.rs`,
`download.rs`, and `bin/mcp.rs` recorded the rules that keep that boundary
safe.

## Decision

- Commands are pass-throughs. The chat commands (`agent_start`, `agent_send`,
  `agent_end`, `agent_cancel`) carry no CLI-dialect knowledge: TypeScript
  builds the argv (`providers/catalog.ts`) and parses every stdout line
  (`src/agents/`). `agent.rs` forwards lines verbatim, captures a bounded
  stderr, and reports the exit code. `config_read`, `storage_read`, and the
  named-document commands never read the shape of what they move.
- Binaries (`agent_start`, `detect_provider`, `run_gh`, `run_git`) resolve
  through the user's login shell so the CLI sees the real `PATH` and its own
  credentials. Ködade never proxies auth. `detect_provider` only probes
  availability, and `detect.rs` interpolates only a bare-name alphabet into the
  fixed login-shell command. On Windows it resolves a real `.exe` or `.cmd`
  first and runs only that path with the fixed `--version` argument.
- `run_gh` and `run_git` accept only allowlisted read-only argv shapes
  validated in `github.rs` and `git.rs`; `git.rs` rejects `-c`, `--exec-path`,
  `--upload-pack`, flag-like refs, `..` in plain refs, leading `:` pathspec
  magic, drive-absolute paths, and traversal. `exec.rs` owns only the
  mechanics: direct exec with no shell, project root as cwd, a hard timeout
  with process-group kill, and a combined output cap where oversized output is
  an error, not a silent truncation. Gh's own git children get the same fixed
  hermetic `GIT_CONFIG_*` entries after inherited ones are removed.
  `git diff --no-index` exiting 1 for "inputs differ" is the one non-zero
  status `exec.rs` accepts.
- The PR selector in `github.rs` is digits-only and each approved flag has one
  exact value and appears once, so no caller flag or positional can reach `gh`.
- Mutating file commands (`fs_create_file`, `fs_create_dir`, `fs_rename`,
  `fs_trash`, `fs_reveal`) take the active `root`, confine the target with
  `pathguard::confine` before touching the filesystem, and then call thin
  `fs.rs` functions on the confined path. Reveal does not mutate, but is
  confined so the surface is uniform. `windows_reveal_command` keeps
  `/select,<path>` as one argv item built from `OsString`, so there is no lossy
  conversion and no `cmd.exe`.
- `open_url` accepts http and https only. An OS handler on a `file://` URL can
  launch an app or installer, and a click in rendered document content must
  never have that power. `open_microphone_privacy_settings` uses a fixed
  per-platform constant, never caller input, so the scheme guard does not
  apply.
- `agent_start` logs run id and byte count only, never provider output.
  Output is capped per run (`agent.rs`); a single over-long NDJSON line is
  skipped, not forwarded. On cap breach the process group is killed and the
  waiter reports the exit like any other termination. The first stderr bytes
  are kept because CLIs print the fatal reason before repeating usage.
- Process liveness is the authority for a run (`agent_list_live`): a webview
  reload or a provider emitting a terminal-looking frame early does not end it.
  Run ids carry a token so a stale waiter cannot remove a newer run that reused
  the id. The id is reserved before slow shell resolution so cancel can mark it;
  the child stays unreaped until input settles so failure cleanup cannot signal
  a reused PID. Cancelling a finished run is a no-op. Stdin closes at spawn for
  one-shot dialects (`claude -p`, `codex exec`) and stays open for
  stream-input; EOF is how Claude Code ends a session gracefully and flushes
  its resumable state. Headless CLIs get environment settings that stop them
  decorating output.
- The tool-detection and download helpers follow one path each:
  `download.rs` is a facade over the mature voice downloader (HTTPS-only,
  resumable, SHA-256-verified, path-confined) so there is no second download
  path. `desktop.rs` preserves an already-validated URI as one literal process
  argument per platform; callers own scheme policy. `bin/mcp.rs` serves the
  KödBrowser tools only in development builds (the embedded browser is
  archived, #62); a public `kodade-mcp` serves KödMem alone and says so.
- `fs_watch` replaces the single active watcher only for a newer generation
  (`WatchManager::replace`), and root and watcher change under one lock so URI
  requests never see a mismatched pair.
- `fs_canonicalize` returns the real location (symlinks, `/tmp` vs
  `/private/tmp`, case) so project dedupe compares real paths.
- Named side documents (`storage_read_doc`, `storage_write_doc`) hold large
  per-thread data such as chat transcripts out of the main document; `name`
  crosses a strict validator so it can never leave the app data dir.
- `license_token_write` mirrors the activated token to app data for the
  `kodade-local` CLI. Rust stays tier-blind; verification and feature selection
  live in the shared TypeScript license module.
- `config_env` reads `%APPDATA%` and `%LOCALAPPDATA%` from the environment,
  never as `home + "AppData/Roaming"`, because profile redirection moves them.
  Some CLIs (opencode) keep Windows global config there. Both are `None` on
  macOS and Linux, and the harness catalog never gets a guessed value. The
  `config_env` test mutates the environment unsafely; that is sound because it
  restores the value immediately after reading, within its own process
  invocation.
- The public-build guard in `commands.rs` reads `cfg!(test)`, so tests can
  assert only the pure helper.

## Consequences

- A new command that parses provider output or builds provider argv in Rust is
  a boundary violation.
- A new binary caller reuses the login-shell resolution and `exec.rs`; it does
  not add a second runner.
