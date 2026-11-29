# ADR 0107: Frontend test environment

Status: accepted
Date: 2026-11-29

## Context

Frontend tests run in happy-dom with mocked Tauri IPC. Two vitest configs and a
shared setup file encode choices that are easy to break.

## Decision

- Tests run in happy-dom so DOM globals (`atob`, `btoa`, `TextEncoder`) exist.
  They test wiring and plumbing, not xterm rendering.
- `src/test-setup.ts` sets `window.__TAURI_INTERNALS__`. The transport selector
  (`src/ipc/transport.ts`) picks the Tauri path when that global exists and the
  WebSocket remote otherwise. The suite exercises the desktop wiring with
  `@tauri-apps` invoke mocked per file, so the global is set for everyone.
  Transport and remote tests that need the web path delete it and re-import the
  module. `vitest.config.ts` marks the runtime as Tauri for the same reason.
- `IS_REACT_ACT_ENVIRONMENT` is set globally. React 19 needs it for `act()` to
  flush updates without a warning per state change, and keeping it global stops
  slower CI hosts from timing out while writing diagnostics.
- `vitest.public.config.ts` is a small second compile that checks the real
  build-time constant. Ordinary tests use the development profile so unfinished
  features keep their coverage, and this suite pins their absence in public
  builds.
- A test file that needs a different environment uses the
  `@vitest-environment` pragma, which vitest reads from the first comment.
  ADR 0001 allows it (`src/update/UpdateCheckAction.test.tsx`).
- A test that runs real processes through `node:` modules is named
  `*.node.test.ts`. `tsconfig.json` excludes that pattern, because loading Node
  types into the app program changes DOM globals such as `setTimeout` for every
  other file. Vitest still runs those files, like the untyped `cli/` tests.

## Consequences

- New tests inherit the Tauri runtime flag and `act()` support by default.
