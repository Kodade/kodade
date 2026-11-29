# ADR 0077: Release manifest, platform capabilities, paths, and colors

Status: accepted
Date: 2026-11-29

## Context

Small modules in `src/release/`, `src/platform/`, and `src/projects/` carried
decisions as comments.

## Decision

- `src/release/manifest.ts` is one compile-time product boundary, separate from
  licensing. A feature that is unavailable in a build cannot return through
  persisted state, a shortcut, or an entitlement.
- KödWork graduated in v1.7.0 and the v2 tabbed shell in v2.0.0. Both stay in
  the manifest so older persisted layouts still fail closed on a build that
  explicitly disables them, without tying them to unrelated development tools.
- The embedded KödBrowser pane (issue #62) is archived. Public builds ship
  without it, and the code stays so it can be revived. A browser pane needs the
  compiled feature and a platform that can host the native child view
  (`src/platform/capabilities.ts`). Every UI decision reads that one gate, so a
  build without the feature has no button, no pane, and no in-app link target.
  The platform check is module-private so no caller can read the platform while
  skipping the feature gate.
- `src/release/guard.ts` rejects a call to a disabled IPC group before native
  execution can be reached, and the group keeps the same static contract.
- The bundled `kodade-mcp` path belongs to the desktop installation
  (`src/platform/capabilities.ts`).
- `src/platform/native-path.ts` leaves paths in the OS form Rust returned. The
  Windows verbatim namespace (`\\?\`) turns off slash conversion and dot
  expansion, so only normal Win32 paths get separator normalization. Device
  namespaces and unsupported verbatim roots are not file paths Ködade can
  persist or compare. The relative-path helper keeps the path's native case and
  separators. Comparison follows native Windows rules, and the returned value is
  never lowercased or slash-normalized.
- `src/projects/colors.ts` gives each identity color a dark and a light
  variant. Dark variants keep the original calm hues. Light variants are darker
  and clear 3:1 against Ködade Light's paper backgrounds (`#faf9f5` base and
  `#f2f0ea` surface). The measured light/base ratios are 3.61, 4.10, 4.15,
  3.68, 3.67, 3.70, 4.54, and 3.97, in palette order: red, orange, amber, green,
  teal, blue, copper, pink.
- Purple left the palette in 1.4.3. Existing project identity choices move the
  retired violet id onto the closest warm brand option, so a saved project keeps
  a valid color.

## Consequences

- A new feature flag goes in the manifest with a fail-closed default.
- A new palette color needs a 3:1 check against both light backgrounds.
