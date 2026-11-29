# ADR 0063: KödWork task store and persisted documents

Status: accepted
Date: 2026-11-29

## Context

A KödWork task is "describe an outcome, an agent works in the background". It
runs a provider CLI, may outlive the pane, and its outcome text is private.

## Decision

- Task state is a progress projection: outcome text, run configuration, plan
  items, tool lines, status, and the final summary. It is deliberately not a
  transcript. A post-run "discuss" turn lives in `discussion`, never in
  `summary`, so a follow-up question cannot overwrite the report the user is
  reading. A discuss turn goes through the same ledger as other runs, so edits
  made during it still get a review, but an empty ledger resolves without
  forcing the task back into review. It is a no-op without a `resumeId`.
- Task documents live outside the main document, one JSON file per task
  (`kodwork/<taskId>.json`, built by the document-name helper in
  `src/kodwork/model.ts`). They are unbounded relative to the main document and
  private, for the same reasons as KödChat transcripts. Rust confines the name
  to the app data directory. Lists and strings are capped so a runaway agent
  cannot grow a document without limit.
- Privacy boundary: outcome, plan, tool details, and summary never leave
  `src/kodwork/store.ts`. The `activity` hooks receive ids, a provider id, and a
  short fixed reason; the KödMem completion checkpoint receives ids and counts
  only, is written on success alone, and its failure is non-fatal. A test
  asserts every argument across every call is an id or a fixed reason.
- The store copies KödChat's discipline: one run per turn with ids of the form
  `<taskId>#<turn>`, so a late exit from a cancelled run cannot be mistaken for
  the new one or resurrect the task; run bookkeeping outside React state;
  debounced per-task writes serialized through a chain so two writes for one
  task never land out of order. Updates to a missing task are ignored. A
  started task keeps its title; a draft re-titles live.
- Every dependency is injected so tests drive the store with the IPC mocks.
  When the compiled release profile disables KödWork, the store refuses to
  register or run anything.
- Parsing a persisted task is defensive. A hand-edited or half-written file
  loads as "no saved task". A task saved while running reloads as `needs-user`,
  since its process died with the app. Pending permission requests and
  in-progress collection do not survive a reload. Resume only continues the
  same provider's session; another CLI cannot resume it.
- A fresh run starts a new CLI session and progress view; a resumed run keeps
  the progress it earned. Produced files must pass the output review gate
  before a successful run is final, and a failed or cancelled run that changed
  files goes through the same gate. Three identical fingerprints from reject
  and resume cycles stop the loop before another paid run.
- The ledger ignores VCS internals, dependency and build-cache directories, and
  junk such as `.DS_Store`. The list is hardcoded on purpose; there is no
  config surface for a small-team tool. The byte ledger stays authoritative
  when git status is unavailable, deletion is never demoted or hidden, and the
  native restore transaction already rolls back a failed verification, so the
  injected test ledger has the same shape.
- A template is offered only when the selected provider sees an installed copy
  of the skill; the pack is already hash-verified by KödHarness.
- The recorded fixtures in `src/kodwork/fixtures/` are frozen. They pair real
  on-disk task documents with the exact `parsePersistedTask` output
  (`migration-fixtures.test.ts`). Never edit an expected file to make a change
  pass: a diff means existing user tasks would load differently after an
  upgrade. A deliberate change to persisted parsing needs a versioned
  migration and new fixtures.

## Consequences

- Changing what the activity hooks or checkpoint receive is a privacy change
  and needs a new ADR.
- A parsing change that alters a frozen fixture fails CI by design.
