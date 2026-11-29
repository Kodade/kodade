# ADR 0045: Settings pages and the KödMem knowledge surface

Status: accepted
Date: 2026-11-29

## Context

The full-page settings view in `src/components/settings/` hosts the KödHarness
tools, the Memory page, and the KödMem knowledge surface. Their mount timing,
reset rules, and failure states were recorded as comments.

## Decision

Settings structure:

- The registry has four sections: General, Providers, Memory, and Advanced.
  Section ids that shipped before this layout still resolve, so persisted deep
  links and older callers land somewhere sensible.
- Advanced is the only section whose content depends on the build. Its
  description, reset, and reset wording come from the manifest. A public build
  has only the harness block and no "Restore defaults". Reset is two steps and
  covers only the active section.
- Development blocks start collapsed, and `SettingsCard` mounts their children
  on first expand. Mounting them runs real side effects (SSH host probes,
  microphone enumeration), which belong to a user who opened the block, not to
  anyone visiting the page.
- `SettingsPage` handles Esc on `window` in the bubble phase. The shortcut
  dispatcher owns capture and claims no Escape binding, and the voice shortcut
  recorder stops Escape there while it is capturing.
- The keybindings list is read from the dispatcher's own binding table, so it
  cannot drift from what the app does.

KödHarness tools:

- The inventory pane is retired. What remains is what a user cannot do by
  opening a file: install and update the KödSkills pack, add a project skill to
  the right directories, and merge one MCP server into a detected config file.
  Each stages a plan confirmed through `ChangeConfirmDialog`.
- The KödSkills picker is a projection over the store's inspected model.
  Checkboxes select ids only. Conflict, provenance, gating, and action
  eligibility stay in `kodskills.ts`.
- "Add MCP server" lists both scopes in one select, because some CLIs keep an
  MCP catalog in one place only. Codex and grok have global files, and claude's
  `.mcp.json` is per project. The chosen target carries its path and format, so
  the merge follows the selection.
- `AmbientPromptSettings` is the only place the invisible background prompt can
  be read, rewritten, or switched off. It edits a local draft, so a half-typed
  prompt is never persisted, and commits on blur.

Knowledge surface (`KnowledgeSurfacePanel`, `MemorySection`):

- Vault workspaces show their existing projects-vault setup unchanged. Local
  workspaces get a plain statement of where knowledge lives, with the vault as
  a collapsed opt-in. Workspaces registered before local knowledge existed get a
  one-click setup action, never an automatic one, and resolution for them is
  read-only.
- "Not resolved yet" and "resolving failed" are distinct from "no surface".
  Neither shows the bare-cohort copy or its setup action, and a placeholder
  covers the wait so a configured workspace never flashes it.
- Registration comes first and the knowledge step is tracked separately, so a
  knowledge failure cannot make the workspace look unusable. The step is
  retryable and `enable_local_knowledge` is idempotent. The surface is
  re-resolved after a vault mapping is saved.

Memory pane (`MemoryPane`):

- MCP clients write through their own stdio process, so the pane refreshes when
  Settings becomes visible and lightly while mounted. The store owns focus and
  document-visibility gating.
- A missing or unreadable runtime config shows as not connected, not as an
  unhandled rejection. Connections are rechecked when the generated command or
  arguments can change.
- The pane fails closed in web mode, including while capabilities resolve. The
  bundled binary is desktop only and is never requested through the remote
  memory transport.
- Automatic reconciliation runs once per mounted workspace. A failure expands
  the reviewed repair flow instead of looping.
- New and non-Git projects still get working memory. The watcher sets a
  baseline if the project becomes a repository.

## Consequences

- A new heavy settings block goes inside a collapsed `SettingsCard`.
- Changing the knowledge cohort logic needs the new-state cases in
  `KnowledgeSurfacePanel.test.tsx`.
