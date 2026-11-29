# ADR 0110: Retire the classic shell

Status: accepted
Date: 2026-11-29

## Context

The tabbed shell has been the default since v2.0.0 (#65). The classic v1 shell
stayed one release as an escape hatch behind a title-bar toggle, a
`shellV2Enabled` setting, and a `shell` release flag that was `true` in every
profile. The toggle reparented the terminal hosts, the layout effect carried
`shellV2` only because the classic panel group remounted, and the document kept
writing `shellV2` and `shellV1Fallback` for older builds. A 2.0 to 1.7 to 2.0
round trip silently dropped the opt-out, because 1.7 rebuilt the document
without the field (#130, #146).

## Decision

- The classic shell, `shellV2Enabled`, `setShellV2Enabled`, the title-bar
  toggle, and the `shell` release feature are deleted. `App` mounts the tabbed
  shell and `TitleBar` always shows the tab pills.
- `shellV2` and `shellV1Fallback` are no longer written. Hydration ignores both
  if a document still has them. With no opt-out left, a downgrade round trip has
  nothing to lose.
- The v1 pane array (`layout`) stays in the document and in the store. It seeds
  the first tabbed boot through `migrateShellLayout`. The classic pane-sizing
  helpers in `src/components/layout.ts` stay because that migration and ADR 0042
  still use them.
- A Kodwork task notification always opens the Task tab; the classic jump into
  the Editor pane's tab strip is gone.

## Consequences

- A user who set the classic escape hatch lands on the tabbed shell after the
  update. There is no way back in the app.
- Older builds reading a newer document see no shell fields and use their own
  defaults.
