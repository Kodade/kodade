# ADR 0076: KödSSH quoting, host validation, and remote tree

Status: accepted
Date: 2026-11-29

## Context

KödSSH builds shell strings from user-influenced text. The reasoning behind its
quoting and its remote file tree was in comments across `src/ssh/`.

## Decision

Single choke point (`src/ssh/command.ts`):

- Every SSH launch and exec string is built here, so quoting and validation sit
  in one tested place. Remote file builders live here too, not in the
  remote-files store, so every remote command stays inside this audited file.
- Host and alias tokens pass a conservative allowlist. The first character must
  be alphanumeric, which blocks a leading `-` that ssh would read as a flag. The
  rest may be alphanumerics and `.`, `-`, `_`, `@`, `:` only, with no
  whitespace, quote, `;`, `$`, or parenthesis. Rust re-checks the same
  allowlist, and `assertHost` serves callers that only need to validate a
  `RemoteTarget.host` before `ssh_exec`.
- `buildSshLaunch` uses `ssh -t <alias>` for a known config host and lets ssh
  resolve HostName, User, and Port. An ad-hoc target uses `ssh -t user@host
  [-p port]`. `parseAdHocHost` returns null, never throws, so the input field
  can validate as the user types. `buildSshLaunch` still throws on a hostile
  host because it is the last line of defense.
- `quotePosix` is the standard single-quote wrap with `'\''` for an embedded
  quote, safe for any bytes. `quoteRemotePath` keeps the `~/…` shorthand: a
  quoted `~` is literal, so a home-relative path becomes an unquoted `~/`
  followed by the quoted suffix, which every remote shell tilde-expands.
- Generated remote commands contain no `"`: quoting uses `'\''`, home paths
  use `~/`, and the default project command is `exec $SHELL -l`. That keeps
  the PowerShell layer below version-independent.
- `quoteRemoteArgv` quotes each element. ssh joins everything after the host
  with spaces before the remote shell sees it, so `foo bar` would otherwise
  split. Only Rust's `ssh_exec` adds the `-o BatchMode=yes <host> --` wrapper,
  and it runs argv as discrete process arguments, so there is no local
  injection surface. TypeScript has no second copy of that wrapper.
- A remote program launch quotes every argument independently so a saved
  endpoint URL cannot become shell syntax. KödChat streams over OpenSSH with no
  pseudo-terminal, which keeps stdin and stdout clean JSON.
- The remote project launch types one line into the local shell, so the whole
  remote command (`cd … && exec …`) travels as one quoted argument. An unquoted
  `&&` would run the `exec` locally after ssh exits. The path is quoted for the
  remote shell first (always POSIX), then the whole command is quoted again for
  the local shell: POSIX escaping on macOS and Linux, PowerShell on Windows.
  Only the path is attacker-influenced. The host is allowlisted and
  `remoteCommand` is trusted catalog text. Unix login shells default to POSIX
  quoting, and only Windows defaults to PowerShell.
- PowerShell single-quoted strings are literal; the only escape inside is a
  doubled `'`. PowerShell then rebuilds a native command line for `ssh.exe`.
  Windows PowerShell 5.1 and pwsh 7.2 do not escape an embedded `"` there,
  pwsh 7.3+ does, and 5.1 lets a trailing backslash escape the closing quote.
  An argument without either is passed the same way by every version, so
  `quotePowerShell` refuses a remote command that contains `"` or ends in `\`
  rather than send it differently per version. The stop-parsing token `--%`
  is no help: pwsh 7 splits its tail into separate arguments.
  `src/ssh/command.windows.node.test.ts` types the launch line into real
  `powershell.exe` and `pwsh` on the Windows runner and compares the argv a
  native program receives.
- There is no cmd quoting branch. `defaultLocalShell` never returned cmd, so the
  branch was dead and had known holes (cmd expands `%VAR%` inside quotes). It
  comes back with a caller and a test.
- The Windows quoting layer is outer only. The inner remote quoting stays POSIX
  because the remote is always POSIX.

Remote tree (`src/ssh/command.ts`, `src/ssh/remoteTree.ts`):

- The listing probe runs through `sh -c <probe>` as one argv element, quoted
  once by `quoteRemoteArgv`. It first checks `command -v` for `find`, `tr`, and
  `head` and exits 127 if one is missing. A pipeline reports only its last
  command's status, so without the check a host with `sh` but no `find` would
  list as an empty directory instead of an unsupported remote.
- It avoids `find -printf` and `-print0` because those are extensions. Each
  match runs POSIX `-exec printf '<marker>:%s\000' {} \;`, so every entry ends
  in a NUL, the one byte a file name cannot hold. `tr '\000\n' '\n\000'` swaps
  NUL and newline so `head -n` still counts entries, and `parseRemoteFind`
  splits on newline and turns each NUL back into a newline. A file name with a
  newline keeps its real name. `src/ssh/remoteProbe.node.test.ts` runs the
  probe on a real `sh`.
  `-maxdepth` is a de facto extension present in GNU, BSD, and every common
  `find`, and no depth cap would be a worse trade-off against the bounded
  recursion requirement. `.git` and `node_modules` are pruned so ordinary repos
  do not exhaust the entry cap. The pipeline ends in `head -n <cap+1>`, so
  truncation shows as a line count over the cap with no second round trip, and
  a runaway tree cannot stream unbounded output.
- The probe `cd`s into the target and runs `find .`, so entries arrive
  `./`-relative. `parseRemoteFind` rejoins them to the literal pinned root,
  which may be `~/…`. This keeps the listing independent of what the remote
  expands `~` to. The `cd` also fails before the pipeline for a bad path,
  so `&&` short-circuits and the failure surfaces as a "failed" listing, not an
  empty one. Matching absolute output against a `~/…` root once produced an
  empty-directory pane, and `src/ssh/remoteTree.test.ts` pins the regression.
- Preview reads one byte past the cap so response length reveals truncation,
  and `head -c` enforces the cap remotely, so a huge file never crosses the
  wire.
- Remote paths are always POSIX, so `remoteTree.ts` splits paths itself and
  does not reuse `src/platform/native-path`, which follows the local
  platform. A root of `/` must not double the slash, or `startsWith("//")`
  would reject every entry.
- A parent that is missing, pruned, or beyond the cap falls back to top level
  so no entry is silently dropped.

Config and model:

- `src/ssh/config.ts` is a pure parser. Only concrete `Host` aliases become
  entries. An alias with a wildcard (`*`, `?`) or a negation (`!`) is skipped,
  since ssh needs only a literal name and Ködade never reimplements OpenSSH
  pattern matching. `hostName`, `user`, and `port` are best-effort display
  metadata from the alias's own block. `Host *` defaults and `Match` blocks are
  not resolved, and a `Match` block ends the current block's key collection so
  its keys never leak into the preceding host. Ssh computes the effective
  config when the terminal connects. Unknown keys are ignored. A later block
  for the same alias never overwrites earlier values, which mirrors OpenSSH's
  first-match-wins.
- `src/ssh/model.ts` is a leaf module with types only and no IPC. A pinned
  target persists in `kodade.json` as host plus path. Project and session ids
  derive from that pair, so reopening restores the same nested chats with no
  extra id to migrate. `\0` cannot appear in a host or path, so it separates
  the key fields. Persisted entries are trusted only when both fields are
  non-empty strings, so a hand-edited document cannot abort hydration. Control
  characters in a persisted path are rejected because they would be typed into
  the PTY mid-quote.
- Remote sessions are ordinary sessions named `ssh <label>` by
  `REMOTE_SESSION_PREFIX`. The explicit `remote` marker is authoritative and
  survives a manual rename. The prefix is the fallback for sessions persisted
  before the marker existed.
- `src/ssh/refresh.ts` registers its listener once at the app shell. Settings
  overlays the still-mounted sidebar, so a second listener would double-scan
  the same config.
- In `src/ssh/command.test.ts` the POSIX describe blocks pass `"posix"`
  explicitly, because happy-dom's navigator reports a non-Mac platform and the
  default would resolve to PowerShell.

## Consequences

- A new remote command goes through `command.ts` and gets a hostile-input test.
- A Windows launch of a remote command with a `"` or a trailing `\` fails
  with an error instead of reaching the remote altered.
