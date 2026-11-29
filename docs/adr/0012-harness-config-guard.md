# ADR 0012: KödHarness config guard

Status: accepted
Date: 2026-11-29

## Context

KödHarness reads and edits agent CLI config (instructions, skills, subagents,
MCP configs) outside the project. `configguard.rs`, `config.rs`, and the
`config_*` commands in `commands.rs` carry the trust rules.

## Decision

- configguard is a different trust model from pathguard. pathguard confines
  mutations to one project root and rejects every escaping symlink.
  configguard authorizes access across a static allowlist of known CLI config
  roots (resolved from the login-shell home) plus the active project root
  passed per call. A path is allowed only if it canonicalizes inside an
  allowlisted root and matches a known artifact shape (name, or extension plus
  a stripped `.disabled` suffix). The allowlist is small and static; the shape
  check is a sanity check, and the allowlist is the real confinement.
- `project_root` and every path come from the frontend and are untrusted.
  Canonicalization landing outside every root blocks the confused-deputy case
  (a crafted path or symlink toward `~/.ssh`). Missing roots are absent from
  the allowlist, and a missing config directory is a normal empty state, not an
  error. Claude's user-scope MCP config is one exact file under home; the root
  allowlist never widens to all of home. Skills containers are literal
  catalog-owned directories under existing Claude and Codex roots, so an
  arbitrary project `skills` directory is never a KödSkills mutation target.
- Access modes: reads and `WriteFile` on an existing file use full
  canonicalization and follow a contained symlink to its referent (an escaping
  link is rejected). `WriteFile` for a new file and `RenameEntry` canonicalize
  the parent and re-attach the literal final component, so a rename of a
  dotfiles-symlinked skill renames the link, never its target.
  `parent_canonical_join` containment catches a symlinked parent that escapes.
- `RenameEntry` authorizes only an entry directly inside a `skills` or `agents`
  directory, so it can never reach an instruction file or MCP config. Its one
  caller is the external skill link snapshot; no command renames an entry. The
  container name is checked on the raw parent, not the resolved one, so a
  whole-directory stow layout (`.claude/skills -> ~/dotfiles/kodade-skills`)
  keeps working. That literal
  check is spoofable, so a resolved container that is itself an allowlisted
  root is rejected: a project `.claude/skills` symlinked to `~/.claude` or to
  the project root would expose the root's own `CLAUDE.md` and `.mcp.json`. An
  existing plain file also needs a known artifact shape; a skill directory only
  needs container membership; a not-yet-existing destination is gated by
  membership alone.
- Backups are `<name>.kodade-bak-<timestamp>` siblings. They are readable and
  restorable through the guard (`ReadBackup`) but never authorized as
  artifacts, and the TypeScript scan skips them. The infix needs a non-empty
  tail so a file named `x.kodade-bak-` is not a backup.
  `backup_belongs_to_target` and `skill_backup_belongs_to_target` require a
  backup to be a sibling of its target with a matching stem, so an authorized
  backup of one file can never be restored over another (a project backup over
  the global `CLAUDE.md`). `config_remove_file` rolls back a file created by a
  failed transaction only when its exact current bytes match the receipt.
- `config_write` is an atomic write with optimistic concurrency: a mismatched
  `expected_hash` means the file changed under the editor and is rejected; the
  prior bytes are backed up first; a new file passes an empty hash and gets no
  backup. A read-only target fails up front, before any backup, so a doomed
  write leaves no orphan backup or temp file. A Unix rename ignores the
  target's own mode bits, so without that check a read-only file would be
  silently replaced. Backup names use dashes, not colons, which Windows
  forbids. Backups are exact byte copies.
- `config_scan` degrades to `Unreadable` on a guard rejection or read failure
  rather than failing the whole harness scan. `scan_dir` recurses one level so
  a skill's `SKILL.md` is visible; `metadata` follows symlinks, so an error on
  a symlink means an orphan. Rust never interprets what an entry means.
- KödSkills directory commands let the native dialog and the source read be one
  command so arbitrary reads are possible only for the directory the user
  chose. Targets are re-authorized after creation so a raced symlink is
  rejected before the child target resolves. `config.rs` rechecks the target
  immediately before the rename that mutates, because staging can be slow, and
  moves first then rechecks the moved tree before deleting, so a racing writer
  cannot widen an install rollback into a broader delete.
- File security is copied by the shared `fs::atomic_write_bytes` (ADR 0013).
  Windows ACLs: `SECURITY_DESCRIPTOR` needs pointer alignment (a `usize`
  buffer provides it with the exact byte capacity). On macOS `fcopyfile` can
  preserve the ACL without copying data; mode bits are applied separately so
  every platform keeps at least the basic permissions. Windows permission tests
  use `icacls` because directory write denial is a DACL concern, not the
  read-only attribute. The fixture that clears the read-only attribute is
  compiled only on Windows, where clearing it cannot broaden Unix mode bits.
- Timestamps use a dependency-free civil-from-days conversion (Howard
  Hinnant's algorithm) in `config.rs`, avoiding a date crate for one stamp.

## Consequences

- New write paths go through `ConfigGuard::authorize` and its tests, including
  the symlink-escape cases.
- A new artifact shape or root is a deliberate edit to the allowlist.
