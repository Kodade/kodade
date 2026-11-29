# ADR 0034: App shell layout and the archived embedded browser

Status: accepted
Date: 2026-11-29

## Context

`src/App.tsx` mounts the tabbed shell, whose terminal hosts live outside
React, and the embedded browser pane was archived in #62 while older builds had
already written configuration for it.

## Decision

**Terminal hosts are never remounted.** The session registry owns the xterm
hosts, so remounting the shell would reparent live canvases mid-session (a
WKWebView/WebGL hazard). Settings covers the workspace instead of replacing it,
with `inert` taking the covered workspace out of focus and the accessibility
tree. Panel `minSize` must be a percentage string, because bare numbers are
pixels. The `~/.ssh/config` listener is app-level, not per component, because
Settings overlays the sidebar without unmounting it and per-component listeners
would scan twice.

The classic v1 shell and its title-bar toggle are gone (ADR 0110).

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
