# ADR 0135: Release builds embed the production license public key

Status: accepted
Date: 2026-11-29

## Context

`LICENSE_PUBLIC_KEY` used to be the public half of the deterministic dev
keypair, whose seed is committed. Any build that shipped it accepted tokens
anyone could mint with `scripts/gen-dev-license.ts`. The production private key
belongs to the license issuer and never enters this repository, so the
production public key has to reach the release build from outside the source.

## Decision

- `src/license/public-key.ts` holds `DEV_LICENSE_PUBLIC_KEY` and resolves
  `LICENSE_PUBLIC_KEY` from the build-time define
  `__KODADE_LICENSE_PUBLIC_KEY__`, falling back to the dev key when it is empty.
  `vite.config.ts` fills the define from the `KODADE_LICENSE_PUBLIC_KEY`
  environment variable, trimmed and lowercased. The vitest configs set it empty,
  so tests, `pnpm tauri dev`, and the CI `pnpm build:public` step use the dev
  key and keep passing.
- The fallback is a plain `||` on a string literal, so a build with a configured
  key folds it away and the dev key is not in the shipped JavaScript.
- The define is read through a `typeof` guard, because the KödLocal CLI imports
  the same module under tsx and esbuild, where Vite defines do not exist. The
  CLI therefore uses the dev key; it is a development resource and the public
  bundle refuses it (`verify-public-release.mjs`).
- `pnpm tauri:build:public` fails closed twice, and only on the release path:
  - before Tauri starts, `node scripts/verify-public-release.mjs --license-key`
    refuses a missing key, a key that is not 64 hex characters, or the dev key;
  - after the frontend build, `scripts/stage-public-resources.mjs` runs
    `verifyReleaseFrontend`, which repeats that check and scans `dist/` for the
    dev key (refused) and the configured key (required).
- The release scripts read the dev key from `src/license/public-key.ts`, so
  there is one copy of it, and a test keeps it equal to the dev fixture keypair.

## Consequences

- Rotating the production key is a change to the release environment, not to
  source. A release machine without `KODADE_LICENSE_PUBLIC_KEY` cannot produce a
  public build.
- A development or QA package (`pnpm tauri build`) still accepts dev tokens, by
  design.
- The Windows NSIS installer is QA-only. The `Windows QA verification`
  workflow builds it with the development config and no production key, names
  its artifacts `kodade-windows-qa-*`, and RELEASING.md says it is not shipped.
  This keeps that workflow green without a production secret in CI. Windows
  becomes a shipped package only when it gets a public build that runs the same
  `--license-key` and `dist/` checks.
