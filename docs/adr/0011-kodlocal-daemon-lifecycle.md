# ADR 0011: KödLocal daemon lifecycle

Status: accepted
Date: 2026-11-29

## Context

`kodade-modeld` is the shared KödLocal inference daemon. The desktop app
(`commands.rs`, `ModeldManager`), the staging scripts, and the KödLocal CLI
all start, probe, or stop it.

## Decision

- `ModeldManager` does not kill its child on app exit. The daemon is shared
  resident-model infrastructure; only the explicit stop command
  (`local_modeld_stop`) ends a daemon this process started.
- Startup waits up to `LOCAL_MODELD_START_ATTEMPTS` x
  `LOCAL_MODELD_START_DELAY` (about 30 seconds). llama.cpp initializes Metal
  before it binds the health endpoint, a cold Apple Silicon launch takes around
  nine seconds, and the old four-second budget reaped healthy daemons. The same
  rule shapes `scripts/kodlocal-delegate-smoke.ts` and the connection-failure
  expectation in `scripts/kodlocal-eval/index.ts`: the daemon binds only after
  the startup model has loaded.
- Only a marker-verified modeld may receive the shutdown route
  (`request_modeld_shutdown` checks `modeld_healthy` first), because any local
  service can occupy a port. A stopped manager never issues a shutdown merely
  because something listens on its remembered port, and the stop path refuses
  an unverified process on the KödLocal port.
  The shutdown request carries the daemon's launch token (ADR 0140); with no
  readable token the desktop does not send it.
- The child handle stays in the state machine through every failed step: a
  failed kill or wait, or a transient HTTP failure on the shutdown request,
  restores the handle (`restore_running_child`, `restore_running`) so a live
  child is never orphaned.
- Resources resolve from the stable packaged path `kodade-local/bin/`; Tauri
  copies `src-tauri/binaries/` there and `scripts/stage-modeld.mjs` builds into
  it. Staged helpers are signed before bundling so release builds keep their
  hardened-runtime signatures and notarization does not reject nested code.
  The tool host and MCP adapter build without either native engine. The
  development package keeps the archived KödBrowser MCP subcommand (#62);
  `scripts/stage-public-resources.mjs` stages only approved helpers, data, and
  legal notices and replaces the development resource map entirely.
- `scripts/vendor-kodskills.mjs` is the only networked step. Runtime
  installation is offline, and maintainers run it before release.

## Consequences

- Closing the app leaves a started daemon running by design.
- Shorter start budgets or looser shutdown checks need a new ADR.
