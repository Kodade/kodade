# ADR 0024: KödMem knowledge surfaces and portable migration

Status: accepted
Date: 2026-11-29

## Context

KödMem keeps a workspace's durable knowledge in a projects vault (Markdown
authority with a rebuildable SQLite projection) or, since the local-surface
work, inside the workspace itself. `memory/projects.rs`, `projects/knowledge`,
`scaffold.rs`, `working.rs`, and `memory/portable/**` implement this. Their
comments recorded the rules below.

## Decision

Knowledge surfaces:

- `Vault` is the original projects-vault mapping; `Local` keeps the same
  documents under `<workspaceRoot>/.kodade/knowledge`. Legacy configs have no
  stored mode and always resolve to `Vault` through the existing mapping. Vault
  surfaces are derived from the mapping and never written to the knowledge
  config table; only local surfaces are an explicit opt-in row.
- The local root is deliberately separate from `.kodade/memory`, which belongs
  to the repo-local working-memory feature and keeps its own `STATE.md` format.
- A vault surface confines to `<vault>/10-Projects`; a local surface confines
  to the knowledge root itself. The confinement failure wording stays
  byte-identical for vault surfaces.
- One knowledge surface per workspace, enforced from both directions:
  `enable_local_knowledge` refuses a vault-mapped workspace, and a local
  surface refuses a vault mapping. Without both, a workspace could hold both
  rows and `workspace_knowledge_surface` would silently prefer the local config
  while a vault mapping looked active. The check runs before lock work (so the
  refusal reports the real reason) and again inside the immediate transaction
  (so a concurrent enable cannot slip between check and write).
  `activate_working_memory` refuses a workspace whose local surface has
  authority; a local surface that is enabled but not yet scaffolded has no
  `Project.md` marker, so working memory checks the stored config directly.
- `enable_local_knowledge` is idempotent and returns the existing surface
  untouched. `disable_local_knowledge` only disables local configs, refuses a
  vault mapping, is idempotent when no surface exists, and leaves files under
  the knowledge root alone. `logical_projects` rows are `RESTRICT`-referenced
  and carry record provenance, so the local project is dropped only when
  nothing references it; otherwise the row stays with `kind = 'local'` and out
  of the vault picker. Local projects can never become a vault mapping target.
- Mapping changes take the same canonical-root locks as portable writes and
  migrations, and sort the exact roots to avoid deadlock when a remap spans two
  logical projects.
- Local project ids mirror `projectIdFromName` in `ProjectsVaultSetup.tsx`
  (NFKD, drop combining marks, collapse non-`[a-z0-9]` runs to a hyphen), so
  they match what the vault setup form would suggest.
- Scaffold plans resolve every artifact against a base directory: the vault
  root for vault surfaces (`10-Projects/<id>/…`, unchanged) and the workspace
  root for local surfaces (`.kodade/knowledge/…` plus a self-ignoring
  `.gitignore`, because the surface owns its whole directory and must not edit
  the user's own ignore file). A local `Project.md` keeps the `projects-vault`
  authority marker verbatim: it means "this folder is the portable KödMem
  authority", is kept for portable-format compatibility, and does not mention
  Obsidian.
- The mapped Markdown projection (`projects/knowledge/source.rs`) enforces a
  native serialized-size ceiling that includes metadata and JSON escaping,
  because KödMCP runs without the frontend.

Portable authority and migration (`memory/portable/**`):

- Markdown is committed before its rebuildable SQLite projection. A small
  machine-local journal keyed by canonical project root makes multi-file
  updates resumable without adding operational files to the vault.
- Migration is native-only. The plan is recomputed under the portable project
  lock, legacy sources are backed up and retained, and the cutover receipt is
  the final vault write; it authorizes only the source snapshots it names by
  digest. Incremental migration plans uncovered components and must not
  re-render notes already imported under a new migration id. A matching receipt
  proves projection and validation already completed.
- Preview and apply validate the whole source, export, and preimage envelope
  and every preview compare-and-swap before the durable recovery namespace is
  created. Structured canonical records must parse before authority changes.
  The derived projection is built while migration-owned notes are still
  hidden, using the prospective authority bytes so the staged knowledge index
  is complete before the final vault write. Rollback happens only if every
  migration-owned target still matches its postimage.
- Recovery rebuilds the exact pre-migration plan from the retained source
  snapshot and the journaled target preimages, so backups and adjacent app-data
  metadata are never their own trust anchor. Recovery mutations bind to the
  identity encoded by their generated postimage, because lane-prefix checks
  alone could redirect rollback within an allowed lane.
- Provenance cannot depend on checkout-local mtimes: an explicit timestamp in
  the source wins, otherwise the stable value `0`. When a byte-identical
  checkout has an older mtime, the latest observation wins so a second local
  registration does not age portable provenance.
- Worklog markers sharing a day are rewritten in one compare-and-swap
  postimage; decision notes have unique canonical paths and plan
  independently. Coalesced duplicates are satisfied by the primary write to the
  same target and add no second receipt. A generated repository wrapper is
  handled from its canonical slot, and historical marker examples inside
  imported Markdown are inert content (`codec.rs`, `authority.rs`): imported
  legacy wrappers are project documents whose body never owns live checkpoint
  entries. Policy callers supply their own bound but do not redeclare product
  lanes. The portable IO envelope is larger than the 8 MiB decoded operation
  cap to allow worst-case JSON escaping while still bounding allocation before
  serde.

## Consequences

- `src-tauri/tests/knowledge_surface.rs` replays fixtures recorded from the
  pre-change tree (schema version 12, commit 436cda0) and asserts byte
  equality, so existing vault users see no data movement.
  `knowledge_surface_capture.rs` generated them; it is a recording tool and the
  fixtures must not be regenerated casually. Run it with
  `cargo test --test knowledge_surface_capture -- --ignored`.
- A local surface that is enabled but not yet scaffolded reports a sync error
  in the project-knowledge context instead of failing the whole context load.
  The test in `knowledge_surface.rs` pins that; the frontend owns how the state
  is presented.
