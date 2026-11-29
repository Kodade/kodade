# ADR 0064: License verification and entitlements

Status: accepted
Date: 2026-11-29

## Context

Pro features are unlocked by a signed token that must verify offline, and a
broken license must never break the app.

## Decision

- A token is `<base64url(payload JSON)>.<base64url(signature)>`. The signature
  covers the UTF-8 bytes of the encoded payload segment, not re-serialized
  JSON, so verification does not depend on key order or whitespace.
  `src/license/codec.ts` holds the format so the verifier and the dev signing
  helper agree byte for byte. Base64url decoding throws on bad input and the
  verifier reports it as malformed. `btoa` and `atob` are used through a binary
  string so no dependency is needed in WKWebView or happy-dom.
- `verifyLicense(token, publicKey, now)` in `src/license/verify.ts` is pure,
  synchronous, and offline, and the only module that touches crypto. Ed25519
  needs SHA-512, so `@noble/hashes` is injected into noble's sync path once at
  load; this avoids WebCrypto. The signature is checked first over the exact
  segment bytes, so tampering is a signature failure, not "malformed". A
  tampered payload and a token signed by another key look the same and return
  no token. Only a valid signature leads to payload decoding, and a payload with
  the wrong shape is malformed. Fields are never trusted without a shape check.
  The time window is then enforced; `issuedAt` in the future is clock skew.
- Only a `valid` result grants features (`src/license/entitlements.ts`). Every
  other outcome collapses to the free tier, so a broken license quietly
  disables paid extras. `hasFeature` is the whole API for feature code, and
  `src/license/index.ts` deliberately does not export the verifier, so nothing
  couples to crypto or tiers.
- `src/license/features.ts` is a typo-safe catalog; it gates nothing by itself.
  Feature flags are plain strings so a new gated feature needs no change to the
  license core.
- `licenseStore` owns activation: paste or import a key, refresh on expiry,
  deactivate. A signature-valid token is persisted and honored even when
  expired, so the tier display and graceful re-check work. A malformed or
  forged key is reported and leaves the current activation untouched. The
  token stays outside state so `refresh()` can re-verify against a new clock
  without reading persistence. Hydration verifies a stored token at
  construction so the app boots into the right tier offline.
- Crypto, clock, and persistence are injected so the store is headless
  testable. Display persistence uses `localStorage`, which exists in the Tauri
  WKWebView, needs no filesystem IPC, and keeps Rust tier-blind. The headless
  mirror receives only a currently verified valid token and is cleared on any
  other result, independently of display persistence. Writes are serialized so
  a later clear cannot finish before an earlier write and leave a stale
  KödLocal entitlement. Storage failure is non-fatal: activation works for the
  session and treats absent storage as free.
- The store exposes entitlements only, never a raw tier flag to Rust, so the
  free-tier path stays byte-identical.
- `src/license/__fixtures__/dev-keypair.ts` signs dev and test tokens with a
  deterministic seed (ASCII `kodade-dev-license-signing-key-0`). The production
  private key lives only in the issuer's secrets. Nothing in the shipping app
  imports that file; tests and `scripts/gen-dev-license.ts` do, and a test fails
  if the fixture key and `DEV_LICENSE_PUBLIC_KEY` diverge.
- `scripts/gen-dev-license.ts` imports the fixture signer, the codec, and the
  feature catalog with explicit `.ts` paths, so it runs under plain Node type
  stripping without its own copy of any of them. A test mints tokens with the
  script and checks them with `verifyLicense`.
- Release builds embed the production public key from the build environment
  and refuse the dev key (ADR 0135).

## Consequences

- Rotating the production public key is a release-environment change; tests
  point at the dev key explicitly.
