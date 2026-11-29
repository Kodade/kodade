# ADR 0043: KödWork tasks and persona runs

Status: accepted
Date: 2026-11-29

## Context

`KodworkPane`, `KodworkSection`, `AgentsTab`, and `src/components/shell/agent-runs.ts`
launch and show background tasks. They share the KödWork store and the KödHarness
staged-change flow, and several ordering and ownership rules lived in comments.

## Decision

Task surfaces:

- The task detail is a progress view (plan items, tool-call lines, status,
  summary, usage). It is not a chat transcript; conversation belongs to
  KödChat.
- Only CLIs with a verified headless stream can run a background task or a
  persona run. Ollama is HTTP chat with no tool loop, so it is absent from
  `KodworkPane` and `AgentsTab` provider choices.
- An auth failure offers the provider's own sign-in in a real terminal, as in
  ADR 0040. The login terminal opens in the active project, so a task that
  belongs to another project disables the button with a hint rather than
  signing in against the wrong project.
- A settled task offers a conversation only once any output review is
  resolved; a live run already has its own steering composer. The conversation
  runs on the same provider session, separate from the report (`summary`) and
  from "Reject & continue", which starts a full new pass. A discuss message is
  never routed through `rejectReview`. The control is disabled, with an
  explanation, when the run captured no resume id.
- `KodworkSection` groups tasks from the Activity projection when it knows the
  session (the store feeds it metadata-only facts) and falls back to the task's
  own state otherwise. Opening a task waits for the files store to point at the
  path, because activating a background project re-roots the tree
  asynchronously.

Persona runs (`agent-runs.ts`, `AgentsTab.tsx`):

- Launching creates a normal KödWork work session and pre-fills its draft with
  the store's own setters. The run engine and its scoped-permission behavior are
  untouched. The provider is set first. The persona's name is applied after
  `setOutcome` so it overrides the title derived from the prompt.
- Selecting a run only points the Task tab at an already-registered task. It
  never changes the active project or a files tab, because viewing a task is a
  read and must not take over the workspace the caller has open. Run progress
  lives on the Task tab, and preparing a run switches the shell there.
- A persona's KödSkills are staged before the task opens, through the same
  `loadKodSkills` and `prepareKodSkills` path as the KödHarness picker, and are
  confirmed by the user, never written silently. The scan is always repeated,
  because a cached model is stale once a skill is installed.
- Staging replaces whatever is staged, and `stageBatch` has no owner check. A
  foreign unconfirmed change must never be clobbered, so the persona surface
  uses its own owner. Its own leftover change is safe to drop because staging
  can be rerun.
- Staging can produce nothing (licence gating, no adapter) and the store records
  why in `mutationError`. A skills problem becomes a non-blocking notice and
  never stops the run. The notice lives in `AgentsTab`, not the editor, because
  the editor unmounts when the run area takes over, and it is dropped when the
  workspace changes. A change staged for a different workspace cannot be shown
  by the dialog yet still blocks the KödHarness pane, so it is cancelled.
- Saving comes first. A save failure leaves `mutationError` set and no run is
  launched.
- Persona connection ids persist as stored. Ids that no longer resolve show as
  removable chips, load never deletes them, and save prunes them, but only after
  connections have loaded, so an early save cannot erase a valid reference. The
  prepare-run notice warns, without blocking, when an attached connection is not
  installed for the chosen provider. Nothing is written automatically.
- An app persona registers connections in the app scope and a project persona
  in its workspace. The editor lists both scopes either way.

## Consequences

- A new launch path must stage skills before opening the task and must not
  call `stageBatch` over a change it does not own.
- Task detail stays out of the Agents tab, so editing a persona and watching a
  run never compete for one pane.
