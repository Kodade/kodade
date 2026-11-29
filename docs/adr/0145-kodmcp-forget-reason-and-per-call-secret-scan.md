# ADR 0145: KödMCP forget reason and per-call secret scan

Status: accepted
Date: 2026-11-29

## Context

`forget_memory` advertised an optional `reason` and then discarded it, because
a KödMem tombstone has no field to hold one. Callers reasonably assumed the
reason was recorded.

The credential scan in `mcp.rs` (`validate_secret` and
`validate_persisted_text`) runs once per tool call over the concatenation of
that call's text fields. A credential split across two `remember` or
`checkpoint` calls, each half below the detector's threshold, is stored in
pieces.

## Decision

`forget_memory` takes no `reason`. `ForgetMemoryParams` has only `id`,
`expectedVersion`, and `expectedContentHash`, so the advertised schema matches
what is stored. A reason column on tombstones is not worth a schema migration
and a projects-vault marker change for a field nothing reads. Old clients that
still send `reason` keep working, because unknown arguments are ignored.

The secret scan stays per call. One tool call is one persistence boundary, and
the scan covers every text field it persists. Scanning across calls would need
per-session state in the MCP server, would join unrelated records into false
positives, and still could not see a secret split across sessions or agents. The
guard exists to stop accidental pastes of a whole credential, not an agent
deliberately splitting one. The limit is stated for users in `docs/README.md`.

## Consequences

- `stdio_advertises_write_tools_only_when_writable` in
  `src-tauri/tests/mcp_stdio.rs` fails if `forget_memory` advertises `reason`
  again.
- Recording why a memory was forgotten would need a tombstone schema change,
  a migration, and an audit field; reopen this ADR first.
- A secret split across calls is stored as written; the user-facing limit in
  `docs/README.md` must change if the scan ever spans calls.
