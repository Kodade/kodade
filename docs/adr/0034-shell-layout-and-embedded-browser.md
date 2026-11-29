# ADR 0034: App shell layout and the archived embedded browser

Status: accepted
Date: 2026-11-29

## Context

`src/App.tsx` composes a resizable workspace whose terminal hosts live outside
React, and the embedded browser pane was archived in #62 while older builds had
already written configuration for it.

## Decision

**Terminal hosts are never remounted.** The session registry owns the xterm
hosts, so remounting the panel group would reparent live canvases mid-session (a
WKWebView/WebGL hazard). Saved pane sizes are applied imperatively
(`setLayout`) after hydration and on rail-mode changes; in rail mode the 44px
constraints win and the saved layout is reapplied untouched when they lift.
Settings covers the workspace instead of replacing it, with `inert` taking the
covered workspace out of focus and the accessibility tree. The panel id stays
`terminal` because persisted layouts are keyed by it.

**Restore.** The classic `Group` is unmounted while the tabbed shell renders, so
`shellV2` is an effect dependency and `defaultLayout` carries the saved sizes:
without both, a user returning through the escape hatch lands on factory widths
and the first drag overwrites the saved layout. react-resizable-panels reconciles
a rail's old constraint after the parent effect, so the effect reasserts the
size on the next frame. Only user-driven changes persist
(`isUserInteraction`), so restoring never re-persists. Panel `minSize` must be a
percentage string, because bare numbers are pixels. The `~/.ssh/config` listener
is app-level, not per component, because Settings overlays the sidebar without
unmounting it and per-component listeners would scan twice.

**Platform seams.** Tauri types positions as physical pixels, but macOS
delivers logical points from WKWebView, so `src/chat/drop-target.ts` scales only
non-macOS positions before the DOMRect test. `src/app/version.ts` reads Tauri's
app metadata, which a browser preview does not expose. `src/app/entitlements.ts`
is an offline selector: features call `hasFeature`, never a verifier, and Rust
never learns tiers. The factory form lets tests inject a flipped instance.

**Archived embedded browser.** The pane is gone, so builds without it fail
closed (`agent-activation.ts`, `link-target.ts`): agent requests are refused with
the same message as other disabled features, and links go to the OS browser
through the allowlisted opener. `agent-setup.ts` never registers the
`kodade-browser` MCP server or its rule in a user's CLIs, and on upgrade removes
what older builds wrote, because the old rule told agents not to fall back to an
external browser and would strand them on a pane that no longer exists.
Ownership is enforced by `merge.ts` (`removeMcpServer` refuses anything that is
not the exact Ködade entry), so a user-authored server of the same name is
reported and left alone. Cleanup is idempotent. The automatic setup keeps the
`Path::is_file` existence proof on the descriptor Rust resolves, to avoid
recreating the ENOENT failure it repairs. Browser input accepts only HTTP(S)
before anything crosses the Rust seam, and a retried create only lets the latest
attempt settle visible state.

**Test environment.** happy-dom reports every offset as zero, which makes
react-resizable-panels sort the separator after both panels; `ChatPane.test.tsx`
gives its nested group realistic vertical positions.

## Consequences

- Moving the layout or terminal registry needs this ADR read first.
- The embedded browser cleanup stays until no supported build can have written
  its configuration.
