# ADR 0060: KödHarness scan model

Status: accepted
Date: 2026-11-29

## Context

KödHarness lists the skills, subagents, instruction files, and MCP servers each
agent CLI reads. The files belong to the user and often live behind dotfiles
symlinks, so the scan must never lose a row, follow a link into a write, or
throw on one bad location.

## Decision

- `src/harness/model.ts` is a leaf module of types and tiny pure helpers, so
  the adapter contract and the scan engine depend on it without cycles.
  Per-CLI matrix cells and per-kind grouping are computed at view time, never
  stored on the inventory.
- `src/harness/scan.ts` is pure: it takes raw `ConfigIpc` listings and returns a
  `HarnessInventory`. No Tauri, no React, so `scan.test.ts` replays it
  headless. Adapters inject into `scanInventory`; `HarnessAdapter` is imported
  as a type locally to avoid a cycle with `src/ipc/contract.ts`.
- MCP servers are artifacts like skills, so a later safe merge targets exactly
  one server entry. `artifactId` builds the stable id
  (`${cli}:${scope}:${kind}:${relpath}`) in one place so the scanner and any
  consumer that rebuilds it cannot drift.
- A broken symlink surfaces as status `orphaned-symlink`, never a silent empty
  row. A non-markdown top-level file is not a skill, but an orphaned link
  always shows because its target is gone and its type is unknown.
- A symlink carries its resolved target, and mutations act on the link entry
  itself, never through it into the dotfiles repo.
- A `.disabled` suffix is a leftover of an earlier Ködade disable mechanic; no
  CLI ships one and Ködade no longer writes it. A disabled entry stays listed
  with `enabled: false`, its display name has the suffix stripped, and its id
  uses the stripped name.
- Backup siblings named `<name>.kodade-bak-<iso>` (written by `config_backup`
  and `config_write`) are readable and restorable through the guard but are
  never artifacts. Editor cruft and VCS directories are skipped; skill and
  subagent directories are the user's content, so only obvious noise is
  filtered.
- Subagents are flat Markdown files; Codex custom agents are TOML profiles, so
  `.toml` is accepted only for Codex locations. A nested directory is not a
  subagent.
- Failures are data. A missing location is normal and produces nothing. An
  unreadable location, a binary or oversized instruction or MCP file, or an
  unparseable MCP config (JSON or TOML) becomes a `HarnessScanError` or one malformed
  read-only artifact. Errors travel in the inventory, so the pane renders an
  inline `role="alert"` banner without a side channel.
- `ScanContext` carries `home` (from the login shell's `ShellEnvironment`) and
  `projectRoot`, so the catalog stores only separator-free path templates. On
  Windows, a catalog entry's `windows` override resolves against
  `appDataRoaming` and `appDataLocal` instead of `home`; opencode keeps its
  global config under `%APPDATA%`. These are undefined on macOS and Linux.
- `src/harness/skill-identity.ts` gives skill copies a provenance-backed logical
  identity for display only. Physical paths remain the mutation boundary, and
  an identity never authorizes a write or turns an unowned directory into a
  managed one.
- `src/harness/skill-targets.ts` derives consumers separately from writable
  roots: one physical root can serve several agents while exactly one adapter
  owns its mutations.

## Consequences

- A scan can run in tests with plain data and always returns an inventory, even
  when some locations fail.
- Adding a CLI is a catalog and adapter change; the model and scanner do not
  change.
