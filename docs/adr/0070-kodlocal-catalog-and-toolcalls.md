# ADR 0070: KödLocal catalog, endpoints, and tool calls

Status: accepted
Date: 2026-11-29

## Context

These decisions were recorded as comments in `src/local/`. They are still true
and the code does not explain them.

## Decision

Catalog (`src/local/models.ts`):

- The catalog's SHA-256 and size values are Hugging Face LFS metadata checked
  on 2026-07-19. The three URLs are immutable file names on the named model
  repositories. Rust verifies the bytes before it atomically installs them, so
  TypeScript never trusts a download.
- `normalizeEndpointBaseURL` accepts only HTTP transports, because only those
  mean anything to the OpenAI backend. It rejects embedded credentials so an
  API key cannot reach the settings document or the picker.
- Saved endpoints are metadata only. No key is persisted (issue #154 tracks a
  secret store). `src/local/models.test.ts` pins that API keys never hydrate
  from the plain settings document.
- Endpoint metadata lives beside the model catalog in the versioned projects
  document. It is entitlement-gated at the UI and launch seam. Gating never
  deletes a user's saved entries.
- `normalizeLocalModelPreferences` reads preferences saved before MLX support,
  which have no format and are necessarily GGUF. New MLX entries persist their
  validated format with the path.
- The browser cannot inspect `config.json` or safetensors. It accepts an
  absolute candidate directory and leaves GGUF and MLX detection to Rust's
  `ModelFormat::from_path`, the same rule `/kod/load` uses.

Memory estimate (`src/local/LocalModels.tsx`): a file name cannot reveal
architecture, so a custom GGUF reserves an 8B-class KV cache instead of
pretending to a precise estimate.

Tool calls (`src/local/toolcall.ts`, `src/local/tools.ts`):

- The grammar compiler supports only the JSON Schema subset the loop can
  validate without coercion.
- GBNF terminals use JSON-compatible quoted strings. Double-stringifying a
  JSON fragment keeps the quote and backslash bytes the model must emit.
- The tool dispatcher accepts only validator-owned execute decisions, never
  raw model text.
- One recent tool result must stay viable inside the 4K baseline after the
  harness, response reserve, pinned goal, and message overhead take their
  share.
- Path arguments keep `..` components so the fixed-root Rust path guard can
  resolve and reject them. TypeScript shapes the relative candidate; Rust is
  the real boundary.

## Consequences

- Changing a catalog URL or digest needs a fresh check against Hugging Face.
- A new tool argument type needs a grammar rule and a validator rule together.
