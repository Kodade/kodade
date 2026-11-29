# ADR 0017: KödLocal CLI boundaries

Status: accepted
Date: 2026-11-29

## Context

`cli/kodade-local/` is the Node entry point for the KödLocal raw chat and Pro
agent REPL. It talks to a native tool host and, optionally, to KödMem.

## Decision

- Tool execution is always delegated to one fixed-root native tool-host
  process per session. The Node entry point owns no file I/O beyond read-only
  harness assembly and its small license and config files.
- Delegate mode is headless. Any tool that still reaches the confirmation seam
  fails closed. Writes use `suggestWrites` unless both gates were met
  (`delegate.ts`).
- KödMem is enhancement-only. A missing binary, an unregistered workspace, or a
  failed handshake never stops the Pro agent loop from starting
  (`memoryMcp.ts` `connectMemoryMcp`, `index.ts`).
- Memory MCP tests (`memoryMcp.test.ts`) use a generous deadline because the
  timer starts when the initialize request is written, and a freshly spawned
  fixture's Node interpreter can take longer than a tight budget under
  full-suite CI load. The deadline is not what those tests verify, and the
  fixture exits as soon as it boots, so the pass path stays fast. The
  malformed-frame test uses the same deadline so Node startup time never turns
  the malformed-frame reason into a timeout reason.
- Dev license minting (`scripts/gen-dev-license.ts`) uses the dev keypair only
  and never mints production licenses.

## Consequences

- A new CLI capability that needs the filesystem goes through the tool host.
