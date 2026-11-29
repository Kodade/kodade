# ADR 0032: Agent connections and skills change CLI config only through review

Status: accepted
Date: 2026-11-29

## Context

Ködade wraps official agent CLIs and never proxies credentials. Personas and
connections point at skills and MCP servers, but making them available means
editing a CLI's own config or skills folder, which belongs to the user.

## Decision

- **A connection is display and intent metadata.** `AgentConnection` in
  `src/agents/connection.ts` never holds a credential. `authNote` is text that
  tells the user what to set up in their own CLI config or keychain (BYOK), and
  the Connections manager has no credential fields.
- **Nothing is written at spawn time.** Enabling a connection or a persona's
  skills is an explicit change staged through `prepareAddMcpServer` or
  `prepareKodSkills` and confirmed in `ChangeConfirmDialog`. The connection
  store only ever writes its own document. `ConnectionsManager.test.tsx` asserts
  that connection CRUD never reaches `prepareAddMcpServer` or
  `confirmPendingChange`.
- **One place turns a connection into a server spec.**
  `mapConnectionToTarget` in `src/agents/connection-install.ts` produces an
  `McpServerSpec`, or a refusal when the target's format and server-map key
  match no known dialect. It never writes. Dialects (`claude-json`,
  `opencode-json`, `toml`) are derived from a target's format and server-map
  key, not the CLI id, so a new CLI that reuses a shape needs no change. Every
  dialect expresses both stdio and http, so there is no per-transport refusal;
  a dialect that cannot express a transport adds that refusal and its test when
  it ships. An unknown combination is refused, not guessed.
- **Remote servers for Codex and Grok write only `url`.** Both read a bare `url`
  key under `[mcp_servers.<name>]` for streamable HTTP. No `http_headers`,
  `headers`, or `bearer_token_env_var` is ever written; credentials stay in the
  user's own CLI config, as with a stdio server. Codex has read `url` ungated
  since rust-v0.44.0 (verified 2026-08-20 against the Codex config reference and
  the Grok Build MCP docs).
- **The catalog is vetted.** Every entry in `src/agents/connections-catalog.ts`
  was checked against vendor documentation on 2026-08-20, and the test pins the
  exact id list so no unvetted server slips in. A server with no trustworthy
  official implementation is left out: fal has no official execution server,
  Gmail's official server is preview-gated while the community one is archived,
  and the reference Filesystem server needs per-user directory arguments (add it
  as a custom stdio connection instead).
- **Install state comes from the existing scan.** The manager reads probes from
  the KödHarness inventory the persona editor already scanned, and
  `confirmPendingChange` rescans after an install, so the manager deliberately
  does not scan itself (no double scan). It stages changes under its own
  pending-change owner so an install never collides with a KödHarness- or
  KödMem-staged change. Probes are read-only fingerprints; a malformed row is
  skipped rather than reported as installed.
- **Persona skills install, never upgrade.** `planPersonaSkills` in
  `src/agents/persona-skills.ts` is pure. A skill with status `update` counts
  as present, so a persona run never upgrades a pack behind the user's back. A
  notice about a skill that cannot be installed never stops the run.

## Consequences

- Any new surface that edits CLI config must stage the change and wait for
  confirmation.
- Adding a catalog entry requires the same documentation check and a test edit.
