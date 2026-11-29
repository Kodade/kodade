# ADR 0031: Persisted agent documents never overwrite what they cannot read

Status: accepted
Date: 2026-11-29

## Context

Personas and connections are stored as one JSON document each in the confined
app-data area, next to the KödChat transcripts and KödWork tasks. A user can
hand-edit them, and an older build can open a document written by a newer one.

## Decision

`src/agents/persona.ts`, `src/agents/connection.ts`, and their stores follow the
same rules, which mirror `src/kodwork/model.ts` (`parsePersistedTask`):

- **Parse defensively.** A malformed entry is skipped, unknown fields on a good
  entry are dropped, and every scope is clamped to a bound constant
  (`MAX_PERSONAS`, `MAX_CONNECTIONS` and the length limits). Parsing never
  throws, so a bug or a hand edit cannot grow a document without limit.
- **A document that cannot be understood returns null.** That means it is not
  an object, or its version is one this build does not know. The store then
  refuses to write: a read error, corrupt JSON, or a forward version marks the
  document unreadable and every mutation rejects until a clean reload. A crash
  mid-read or a downgrade can never wipe a user's data. A missing document is a
  clean bootstrap and stays writable.
- **A read error may be transient**, so the memoized load promise is cleared
  and a later `load()` can retry. Concurrent callers share one read.
- **Project buckets are keyed by `projectId`** and a key such as `__proto__`
  is dropped, because assigning it by bracket notation would rewrite the
  prototype. An emptied project bucket is removed so the document does not
  collect dead keys. A project's records never appear in another project or the
  app scope.
- **The write path validates what the read path would drop.** `createPersona`
  rejects a blank `providerId` and `createConnection` rejects an unusable
  transport, so nothing is saved that disappears on the next load. Both the
  write and parse paths use one normalizer so the two invariants cannot drift.
- **The store owns id and clock injection**, so tests stay deterministic.
  Callers supply content; ids and timestamps are stamped on mint.
- **The document version moves only with a real migration.**

**Persona runs.** A persona fills a KödWork draft's prompt and provider only
(`src/agents/persona-run.ts`). It carries no access level, so a launched run
keeps the task model's default. Skills and connections are not draft fields;
they are made available by installing into the provider's own folders (ADR 0032).
A persona-launched task is titled from the persona's name and the date, never
from its prompt (issue #103): the default titler lifts leading words from the
outcome, and a system prompt like "You are the Code Reviewer, a recurring review
agent" would invent schedule semantics the task was never configured with.

## Consequences

- Adding a persisted record type means reusing these rules, not inventing new
  ones.
- A user who corrupts a document sees an unreadable state in the UI and keeps
  their bytes on disk until they fix or remove the file.
