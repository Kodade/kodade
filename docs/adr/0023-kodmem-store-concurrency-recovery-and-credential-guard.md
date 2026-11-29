# ADR 0023: KödMem store concurrency, recovery, and credential guard

Status: accepted
Date: 2026-11-29

## Context

`src-tauri/src/memory.rs` is a SQLite store shared by several threads and
processes (the app and KödMCP). `memory/credential.rs` and `mcp.rs` decide what
may be saved. The reasons behind their ordering and limits lived in comments.

## Decision

Open, migration, and journal mode (`memory.rs`):

- First-open migration and the rollback-to-WAL journal change are serialized
  across every opener, threads and processes alike, by holding the recovery
  lock exclusively. One opener migrates while the rest wait on the OS file
  lock. While the database is still in rollback-journal mode a lock upgrade can
  return `SQLITE_BUSY` immediately even with a `busy_timeout`, so contention
  must not reach SQLite's page locks. After WAL is set, per-operation
  connections take a shared lock and use `busy_timeout` for normal write
  concurrency.
- Journal mode is persistent database state, so it is set while opening the
  store, not on every short-lived operation, to avoid contention on repeated
  mode changes.
- A caller that waited for the file lock runs the full initializer again,
  because another process may have replaced the database in the meantime; this
  both detects the replacement and guarantees it is migrated and valid.
- Corruption unwinds every shared connection before recovery takes the
  exclusive lock, because recovering while still holding a shared connection
  would attempt a lock upgrade. Windows will not rename an open SQLite
  database, so SQLite and all its statements are closed before exclusive
  recovery begins.
- A recovered replacement database is healthy but has no workspace
  registration, matching cross-process recovery. Search that races with
  recovery may therefore see an unregistered workspace.

Mutations and audit (`memory.rs`):

- Workspace purge is deliberately the one mutation with no audit entry.
  Deleting a workspace cascades to `mcp_audit`, so an inserted purge record
  would vanish in the same transaction and mislead users. The store test for
  purge asserts this.
- Tombstone listing applies the workspace's configured restore window as a
  cutoff. Retention removes expired rows in batches, so the cutoff keeps a
  stale, not-yet-purged row from appearing restorable.
- The knowledge-surface migration is additive: existing logical projects keep
  the vault kind and no config row is written for existing mappings, so a mapped
  workspace resolves as it did before. The mapping lookup uses `COALESCE` so
  mapped workspaces stay on the identical query and only local surfaces fall
  through.
- `resolve_mcp_binary_path` in `memory/commands.rs` prefers the `kodade-mcp`
  helper next to the app executable. `Contents/MacOS` is stable across the
  public and development bundles, while resource paths differ by profile, so
  recording a resource path in an MCP client config would break the connection
  after switching package flavors.

Credential guard (`memory/credential.rs`): the guard fails closed. It is
deliberately conservative rather than pretending arbitrary prose can be
classified: it rejects well-known credential forms and values assigned to
credential-shaped keys, and accepts explicit template values. A Bearer or Basic
value counts when attached to an authorization header, since that is a concrete
request credential even when an OAuth provider makes the value opaque. Quoted
JSON and JavaScript object forms are accepted as wrappers only narrowly and
still need a real header separator, so prose about authorization passes. The
detector's own marker strings are split so source-secret scanners do not flag
the detector as a key.

MCP limits (`mcp.rs`, `mcp/provider_context.rs`): one tool call is one
persistence boundary, so the secret scan covers all its text fields; secrets
split across calls are out of scope (ADR 0145). `forget_memory` takes no
reason, because tombstones have nowhere to store one (ADR 0145). `CallToolResult` carries text and
structured JSON, so the provider context budget leaves room for the JSON-RPC
envelope to keep the whole stdio response under 64 KiB. If pathological
metadata and escaping still overflow, the projection keeps the
highest-priority item in each context lane, and a final deterministic fallback
keeps the response keys while emptying optional collections and bounding every
remaining scalar.

## Consequences

- `src-tauri/tests/memory_store.rs` covers concurrent first open, crash
  recovery (skipping SQLite destructors to model a crashed writer), and the
  purge-without-audit rule.
- Changing the order of lock, migrate, and journal-mode steps needs this ADR
  read first.
