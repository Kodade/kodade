# ADR 0044: KödSSH remote panes and Pro gating

Status: accepted
Date: 2026-11-29

## Context

`RemoteHostsSection`, `RemoteFilesPane`, and `RemotePreviewPane` expose remote
hosts in the sidebar and editor. They are Pro features with a free-tier limit,
and they build ssh command strings, so their gating and quoting rules need a
record.

## Decision

Gating:

- Pro surfaces are hidden, not shown disabled, with an honest lock row that
  names a real host. This follows the `HarnessPane` precedent.
- `RemoteFilesPane` and `RemotePreviewPane` gate rendering, not just the
  affordance that opens the tab, because a persisted tab can outlive a
  downgraded entitlement. A locked pane makes no list call at all.
- The free-tier cap counts open remote tabs, not live connections. When ssh
  exits, the tab stays open and counted until closed, and the lock-row copy says
  so. `isRemoteSession` uses the durable marker, so a renamed remote tab still
  counts. The count is read from the store at click time, not from the render
  closure, so two clicks in one frame cannot both pass the cap.

Remote panes:

- `RemoteFilesPane` is a read-only browser. The whole tree comes back in one
  capped `find` probe (`src/store/remoteFiles.ts`), so expand and collapse are
  local UI state over fetched data.
- `RemotePreviewPane` is a read-only CodeMirror view with no update listener
  and no save keymap. Editing remote files is out of scope. It rebuilds per
  host and path and subscribes to the theme, so colors follow theme switches.

Sidebar section:

- The main sidebar is a project tree. Saved targets mirror the KödChat project
  groups and nest their chats and terminals. Host discovery, ad-hoc connections,
  provider probes, and target actions stay in Settings, Advanced, KödSSH, which
  renders the same component (`SshSection`).
- The store hydrates lazily, on first render of the section, and does not
  auto-initialize elsewhere.
- Agent CLIs are detected on any pinned target not yet probed. Detections are
  read with `getState()` so a probe result does not retrigger the effect.
- Connecting and launching share one launcher built on `launchInSession`. It
  owns the active-project check, the cap re-check, and error surfacing.
- A remote command, such as `cd … && exec claude`, is passed to ssh as one
  quoted local argument so `&&` and `exec` run on the remote shell. On Windows
  the outer quoting is PowerShell's, with doubled single quotes. The tests drive
  that path through the real component.
- The connect button's tooltip goes through `buildSshLaunch`, the single choke
  point for every ssh command string (`src/ssh/command.ts`). It falls back to
  the bare alias and never throws during render.
- A failure to read the ssh config leaves ad-hoc connect usable; only the parsed
  host list is degraded. Every remote call shows a state: detecting, launch
  buttons, or "nothing found". A probe that errors (timeout, rejected exec)
  shows its own reason per provider. A clean "not found" gets no line of its
  own, since the absence of a launch button already says it.

## Consequences

- A new remote surface must gate its render and take the same cap path.
- Building an ssh command outside `src/ssh/command.ts` bypasses the allowlist.
