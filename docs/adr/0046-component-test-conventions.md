# ADR 0046: Component test conventions

Status: accepted
Date: 2026-11-29

## Context

Component tests under `src/components/` run in happy-dom with React 18 and
share module-global stores. A few conventions keep them stable on a loaded CI
runner.

## Decision

- Wait on the concrete outcome, such as a dialog rendering or a callback being
  invoked, never on a fixed delay. Preview batches, reconciliation, and
  agent-setup sections are assembled from several async reads that can finish
  after a fixed sleep under CI load.
- Restore real timers first in cleanup, so an unmount and every later test run
  on the real clock even when a fake-timer test failed before its own cleanup.
- Set a controlled input's value through the native prototype setter and then
  dispatch a bubbling event. A plain assignment bypasses React's tracked setter,
  so `onChange` never fires from a raw `input` event.

## Consequences

- New tests that need async settling poll for the outcome they assert.
