# ADR 0131: Saved KödLocal endpoints stay key-free

Status: accepted
Date: 2026-11-29

## Context

A saved OpenAI-compatible endpoint (`SavedLocalEndpoint` in
`src/local/models.ts`) holds a label, a base URL, and a note. A backend that
needs an API key cannot be saved with one. Issue #154 proposed a platform
secret store: the macOS Keychain first, then the Windows Credential Manager,
with only a reference kept in the settings document.

## Decision

- Endpoints stay key-free. The settings document, the picker, and the URL
  validator never carry a credential, and `normalizeEndpointBaseURL` still
  rejects embedded `user:password@` URLs.
- A secret store is not built in this change. It needs a new native dependency
  and a per-platform backend, Rust commands with their IPC contract and mock,
  a key field in the form, and key lookup wherever a backend is constructed.
  Only macOS could be tested here, and Windows needs its own store. That is a
  feature, not a focused fix.
- The UI says so and names the way out: the Saved backends panel states that
  Ködade does not store API keys, and that a backend needing auth should sit
  behind a proxy or tunnel on the same network that adds it.
- Revisit when a second feature needs a stored secret, so one store serves
  both.

## Consequences

- A protected hosted endpoint cannot be used directly from Ködade.
- No secret ever reaches the versioned settings document.
- `src/local/models.test.ts` pins that a key in a stored endpoint does not
  hydrate, and that the panel copy names the limit and the workaround.
