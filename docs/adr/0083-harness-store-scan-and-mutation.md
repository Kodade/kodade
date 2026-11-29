# ADR 0083: KödHarness store scan and mutation rules

Status: accepted
Date: 2026-11-29

## Context

`src/store/harness.ts` (`createHarnessStore`) is a Zustand vanilla store with
injected dependencies, the same shape as the GitHub store. It scans every
injected adapter into one inventory for the pane and applies config changes
through a plan, confirm, apply, verify flow.

## Decision

- `rescan` is generation-guarded. Each call takes `++generation` and drops its
  result when a newer rescan has started, whichever scope or project it was
  for, so a slow stale scan cannot overwrite fresh data. This includes the
  trailing rescan after a confirmed change. `rescan` takes an already-built
  scan context so tests can pass a hand-built one.
- `rescanProject` builds the real scan context from the `config_env` IPC
  (home and platform) and then calls `rescan`. A `config.env()` failure
  surfaces through `scanError`, like an adapter failure. The store remembers
  the last scope and project root so a post-mutation rescan can reuse them.
- Reading an artifact's raw file for the `[view]` preview goes through the same
  guarded `ConfigIpc` as the scan, never a second seam.
- Planning is disk-free. `prepareEdit`, `prepareAddMcpServer`, and the batch
  preparers build the `ConfigChange` and stage it as
  `pendingChange`. Nothing is written until `confirmPendingChange`. A planning
  failure surfaces through `mutationError` and stages nothing; a corrupt
  config, a duplicate server, or an over-broad diff all count as failures.
  `prepareEdit` reads the current bytes for the diff and the optimistic hash.
  `prepareAddMcpServer` stages a format-preserving single-key merge.
- A staged change records its `owner` (surface and scope). A different pane may
  leave it staged but must not show or apply it as its own.
- `confirmPendingChange` applies, then verifies. On a verify failure it
  restores from the receipt and surfaces the reason. If the restore also fails,
  both reasons are kept so the original rejection stays visible. A batch that
  fails partway rolls back the earlier items in reverse order, each adapter
  owning its inverse. Either outcome rescans the last scope, and the staged
  change clears when done. `cancelPendingChange` clears it without touching
  disk.
- `PendingChange.items` is the only representation of the staged changes. A
  single change is a one-item batch, and the dialog and
  `confirmPendingChange` read `items` alone.
- There is no enable or disable action. A `.disabled` entry on disk still scans
  as a disabled artifact, but nothing in Ködade stages the rename.

## Consequences

- New mutation kinds must plan without writing and must go through
  `confirmPendingChange` so verify and rollback apply.
