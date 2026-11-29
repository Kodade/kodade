# ADR 0090: The persisted app document

Status: accepted
Date: 2026-11-29

## Context

`src/store/projects.ts` owns the one JSON document that holds projects, session
identities, layout, and per-project settings. Rust only reads and writes it.
Users hand-edit it, older builds rewrite it, and the app can mutate state
before the disk read finishes.

## Decision

- The shape and versioning of the document live in `projects.ts`
  (`PersistedDoc`), not in Rust. Every injected dependency (storage IPC,
  terminal registry) is a mock seam so the store is tested headless.
- New fields are optional and additive, and `STORAGE_VERSION` stays 1.
  `hydrate` tolerates a field being absent, malformed, or partly corrupt and
  drops only the bad entries. Entries from a hand-edited document must never
  abort hydration.
- Persistence is gated on hydration. Every persisted mutation awaits the
  hydration gate in `hydrate`, so an early write cannot replace the saved
  document with an empty store. Writes in `persist` are chained so two
  in-flight writes cannot land out of order; each write snapshots state when it
  runs. `flushPersist` and the debounce timer share this path.
- A change made in this session outranks the stale document when hydration
  lands (theme, sidebar mode, files-pane collapse, default chat provider, shell
  layout, background prompt). The background prompt settings use a
  changed-this-session flag each, so a change back to the default wins too
  (ADR 0111). Pinned remote targets are unioned, runtime first.
  A project added during hydration survives and wins path collisions.
- Per-project data keyed by path (`reviewChecks`, `voiceVocabulary`, `openTabs`)
  is pruned when its project is removed. `reviewChecks` keeps at most
  `MAX_REVIEW_SCOPES_PER_PROJECT` scopes, evicting the oldest `updatedAt`
  (ties break by insertion order). Vocabulary keeps the first
  `MAX_VOICE_VOCABULARY_TERMS_PER_PROJECT` terms, trimmed to
  `MAX_VOICE_VOCABULARY_TERM_LENGTH`. Caps apply on write and on read.
- Pane sizes are an app-level preference. Valid sizes are four non-negative
  percentages summing to about 100, so a hand-edited `[0,0,0,0]` cannot restore
  a crushed layout. The old per-project layout is read only to migrate.
- The tabbed shell is the only shell. The retired `shellV2` and
  `shellV1Fallback` fields are ignored on read and no longer written (ADR 0110).
  The `shell` layout is written only once the user has changed it or the
  document already held one, so the pane array in `layout` keeps seeding the
  first tabbed boot.
- The Ködade background prompt is stored as an override only. The default text
  ships in `harness/ambient.ts`, and an override is capped on read at
  `MAX_AMBIENT_PROMPT_LENGTH`.
- The default chat provider must be a CLI with a verified headless stream, so
  a hand-edited or newly unsupported id falls back to the default.
- The session `kind` discriminant is additive. An absent kind means a terminal
  session, so every document written before KödChat restores unchanged.

## Consequences

- A new field needs a hydrate rule, a persist rule, and a removal rule if it is
  per project.
- A pre-hydration change is never lost to the saved document, including a change
  back to a default, as long as the setting has a changed-this-session flag.
  Other settings still compare against their default (ADR 0111).
