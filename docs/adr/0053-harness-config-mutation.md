# ADR 0053: KödHarness config mutation and safe merge

Status: accepted
Date: 2026-11-29

## Context

KödHarness reads and changes third-party CLI config: skills, subagents,
instruction files, and MCP server entries. The adapter contract is
`src/harness/contract.ts`; the generic engine is `harness/adapters/shared.ts`;
format-preserving MCP merge is `harness/merge.ts`.

## Decision

Reads:
- `harness/adapters/read.ts` stays dependency-light because the desktop's full
  adapters and KödLocal's bundled Node CLI both use it, and the headless bundle
  must not pull in mutation parsers.
- `scan` returns an envelope of artifacts plus an optional error, so an
  unreadable location's `HarnessScanError` reaches the inventory without a side
  channel or a phantom "unreadable" artifact.
- Path templates are structured as a base plus segments joined with `nativeJoin`,
  so separators are correct on macOS and Windows and the catalog hardcodes none.
  Windows-only bases fall back to `home` when the field is missing, because a
  degraded sane path beats a silent nonsense one. A template's `windows`
  override avoids a second catalog entry per scope that could drift. Codex uses
  `%USERPROFILE%\.codex` on Windows, and opencode resolves via
  `xdg-basedir` to `%USERPROFILE%\.config\opencode`; neither consults
  `%APPDATA%`, and tests cover non-ASCII Windows usernames.
- `matrix.ts` collapses artifacts with one logical identity into a row: the same
  path, the same symlink target, or the same validated managed-copy identity.
  Physical aliases stay on the row so the UI does not pretend one toggle controls
  several paths. It is recomputed from the scan and never stored.
- KödSkills discovery may include legacy and compatibility roots, but installs
  use each provider's preferred catalog target, and physical targets are
  deduplicated before plans are built. A marker counts as provenance only when
  its hashes match a version in the vendored manifest. The bundle is verified
  against the manifest before any target is inspected, and the planning step is
  the last product-logic gate before each adapter validates independently.

Mutations:
- One discipline: `plan` never touches disk, `apply` is the only writer,
  `verify` rescans or rereads, and `restore` inverts. `ConfigChange` carries
  `projectRoot` end to end because the guarded config IPC authorizes writes per
  root.
- A `dir-rename` toggles a `.disabled` suffix, reversibly, because no CLI ships
  a disable switch. The rename acts on the link for a symlinked skill and never
  writes through into a dotfiles target. The inverse rename is the restore, so
  there is no byte backup. Single-file skills are fingerprinted before the
  rename and checked after; a directory has no fingerprint, and its presence at
  the new path with the source gone is the evidence.
- Byte writes (markdown edit, structured merge) go through the guarded
  `config_write`, which backs up the prior file and enforces the sha-256
  optimistic-concurrency hash. `plan` reads the current bytes for the diff and
  hash. A whole-file replace is allowed only for the user's own instruction
  files, which may sit outside the project root (global `CLAUDE.md`), so they
  route through the config guard, not the path guard. Verify rereads and fails
  on any drift, and the store restores from the receipt's backup. A new file has
  no backup, so restore removes only the exact bytes written.
- `sha256Hex` matches Rust's `sha256_hex` and reuses `@noble/hashes`. The
  rename fingerprint is FNV-1a, which is only an equality check, not a security
  boundary, and avoids an async Web Crypto dependency in the headless path.

Safe merge (`merge.ts`):
- Pure and headless. Adding one server must change exactly one key and leave
  every other byte of the file alone, or throw before any write. Both formats
  re-parse the result and assert this single-key invariant.
- JSON and JSONC use `jsonc-parser` `modify` with no `formattingOptions`;
  with them it reflows the whole enclosing object and mangles a hand-tuned
  neighbor. TOML appends a freshly serialized table, which leaves prior bytes
  untouched, using the file's line ending and one blank line before it.
- A source that does not parse aborts the merge; a tolerant parse is the wrong
  tool for a config we cannot trust. A leading UTF-8 BOM is stripped for
  parsing only and survives in the output.
- If `keyPath` already holds a non-object, or a TOML inline table (frozen by
  the spec), the merge refuses with a clear message rather than leak a raw
  `jsonc-parser` error or write invalid TOML.
- An existing entry is updated only when its command path matches, or when a
  known Ködade bundle path differs only in the `kodade.app`/`Kodade.app`
  casing or an obsolete helper location inside the same app bundle. Every other
  duplicate is refused, and the TOML replace keeps comments that precede the
  next table, since TOML has no table terminator.

Testing: `merge.fuzz.test.ts` uses a small seeded PRNG instead of a fuzzing
library, so a failure reproduces from its printed seed and the corpus runs in
milliseconds. TOML has no null, so generators avoid it, and comments go only
before top-level table headers, which `smol-toml` always uses for nested objects.

## Consequences

- Changing a third-party config never reformats it.
- Windows quirks live in data (`windows` overrides), not in adapter code.
- The `dir-rename` kind has no live producer; its removal is tracked in issue #145.
