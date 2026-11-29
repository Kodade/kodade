# ADR 0106: In-app updater

Status: accepted
Date: 2026-11-29

## Context

The updater (issue #98) checks GitHub Releases, downloads, and restarts. It
must never interrupt launch, and builds without an updater endpoint must stay
quiet.

## Decision

- `src/update/updateStore.ts` is a vanilla Zustand store. The check, download,
  and relaunch are injected (`src/update/updater.ts` has the real Tauri
  wiring), so the logic runs under vitest without a Tauri runtime and imports
  nothing from `@tauri-apps`. Its download event and update types mirror the
  plugin's.
- The flow is `check → available → downloading → ready-to-restart`.
- A launch check is always silent: offline or rate-limited shows nothing. A
  manual "Check for updates…" also reports "up to date" or an error so the
  click is never a no-op (`UpdateCheckAction`). `UpdateNotice` is the
  non-blocking banner and renders only once an update is found, downloading, or
  ready; idle, checking, up to date, and error never render there.
- The live `Update` resource is a handle `install()` needs, not state. It is held
  outside state and cleared when the flow returns to idle or up to date.
- An installed update stays ready for restart and overlapping operations are
  refused.
- A build without the updater plugin configured (the dev and QA package; see
  `tauri.public.conf.json`) has no endpoint. `check()` then resolves null or
  rejects, and `checkForUpdate` treats both as nothing to do when silent.
- The launch check is fired once from the app root effect.

## Consequences

- Tests drive the store with fakes and pin the silent-launch, manual-check,
  progress, and restart-gate contracts.
