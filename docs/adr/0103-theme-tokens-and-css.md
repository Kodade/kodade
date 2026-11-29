# ADR 0103: Theme tokens, the applier, and CSS fallbacks

Status: accepted
Date: 2026-11-29

## Context

One look has to drive three surfaces: the UI chrome (Tailwind), the xterm
palette, and the CodeMirror editor. The rules were spread over comments in
`src/themes/`, `src/store/theme.ts`, and `src/styles.css`.

## Decision

**One token object per theme** (`src/themes/schema.ts`). A `Theme` drives UI
chrome (CSS variables read through Tailwind `@theme`), the xterm `ITheme`, and
the CodeMirror highlight style and view theme. Adding a theme is one new file
that exports a `Theme`; everything else reads the keys generically.
`UI_KEYS`, `TERMINAL_KEYS`, and `SYNTAX_KEYS` are exported so
`src/themes/themes.test.ts` asserts completeness without a second hand-kept
list. `commentItalic` is an optional flag, not a color, so it is excluded from
`SYNTAX_KEYS`.

- Syntax colors are one flat, language-agnostic set deep enough to tell tags,
  attributes, and strings apart in tsx, rust, css, html, json, and md. Each key
  comes from the theme's official upstream palette.
- Shape tokens (`ChromeTokens`) map to `--kd-radius-*`, which `styles.css`
  feeds into Tailwind's `--radius-*` namespace, so `rounded-sm|md|lg|xl` follow
  the theme. `rounded-full` stays Tailwind's static value because a pill has no
  tunable size, so there is no `--radius-full`.

**Applier** (`src/themes/applier.ts`).

- `CSS_VARS` and `CHROME_VARS` map tokens to custom properties on `:root`.
  `styles.css` repeats that mapping in its `@theme` block, and the applier's
  inline `:root` values override the CSS fallbacks.
  `src/themes/css-sync.test.ts` parses `styles.css` and fails when a fallback,
  a radius, or a light-scheme value drifts from the theme files or the maps. Shape tokens ride along
  with colors so a swap re-skins radii.
- `color-scheme` follows the appearance so native controls and scrollbars match.
- Status colors (success, warning, error) derive from the theme's own ANSI
  green, yellow, and red, which are legible on its background by construction.
  This avoids hardcoded emerald, amber, and red that fail on light themes.
  File-icon tints come from the ANSI palette too, so the tree is colored but
  muted and re-skins with the theme (consumed by `src/icons/file-icons.tsx`).
- `toCodeMirrorTheme` returns one `Extension` so `EditorPane` can drop it into a
  `Compartment` and reconfigure live. `buildHighlightStyle` is exported for
  tests. In the tag map, specific tags (definitions, function-of-property) come
  before the generic ones they derive from so they win, and every color comes
  from the palette.
- The editor uses the brand default face (DESIGN.md §3) with the same fallback
  chain as the terminal.

**Ködade themes.**

- There is one look in a dark and a light variant, plus an implicit "system"
  selection that follows the OS (`src/themes/index.ts`). Order there is the
  picker order.
- Dark (`src/themes/kodade-dark.ts`) uses neutral gray surfaces, not warm
  charcoal (issue #96: the warm tiers read brownish next to reference apps).
  Chrome sits on the darker `surface`, work surfaces on `bg`, and the terminal
  one step below `bg`, so pane depth comes from the tiers. Only surface and
  text tokens moved; ANSI and syntax hues are unchanged.
- Light uses warm paper surfaces, with hues darkened so body-text tokens hold
  at least 4.5:1 on their surfaces. The same layering applies.
- The terminal ANSI `white` in Ködade Dark and `brightBlack` in Ködade Light
  keep their pre-refresh hex on purpose. The ANSI palette is held stable, so
  they no longer mirror `ui.text` and `ui.textDim`.
  `src/themes/css-sync.test.ts` pins both values and asserts they differ from
  those ui tokens.
- Both themes share one radius scale because radii do not depend on appearance.
- Brand amber lives in `src/themes/brand.ts`, with a deeper variant for text
  and controls on light surfaces.

**Selection store** (`src/store/theme.ts`).

- The store owns the selection (`"system"` or a theme id) and its resolution.
  Reading the OS appearance, applying to DOM, xterm and CodeMirror, and saving
  are all injected, so tests use fakes and components stay thin views.
- An unknown or missing id resolves to the system-following theme, and
  `coerceSelection` rewrites it to `"system"`, so the picker matches reality
  and OS changes keep working (`resolveTheme` alone would keep the dead id).
  This is how ids saved before the six-theme collapse (such as
  `catppuccin-mocha`) land on the right appearance without migration code.
- Apply runs only when the resolved theme actually changed. A system flip is not
  a user choice, so it does not persist. `reapply` pushes the current theme to
  the surfaces on boot and does not persist.

**CSS** (`src/styles.css`).

- Components use semantic tokens (`bg-bg`, `text-text`, `border-border`), never
  hardcoded zinc colors. The `@theme` fallbacks are Ködade Dark so the app is
  legible before the first `applyCssVars()`.
- Under `prefers-color-scheme: light` the stylesheet defines the Ködade Light
  variables, so first paint on a light system does not flash dark. An explicit
  saved dark theme on a light system may flash light for one frame; that is the
  accepted trade-off, since the applier's inline vars override these.
- The type scale is bumped one pixel (`text-xs` 13, `sm` 15, `base` 17, `lg` 19,
  `xl` 21) because app type ran 1–2px small against reference desktop apps
  (issue #96). Only font size changes; line heights keep Tailwind's defaults.
  `--text-2xs` (11px) is font-size only, so it is a drop-in for the old
  `text-[10px]`, which inherited its line height. Every `text-[10px]` call site
  now uses `text-2xs`; the one-pixel bump matches the rest of the scale. Do
  not add `text-[10px]` back.
- The status-dot pulse (`kd-dot-pulse`, DESIGN.md §4.6) uses `currentColor`, so
  it must be paired with a `text-*` utility on the same element. The sidebar
  toggles the class from session state. Under `prefers-reduced-motion` the
  animation stops but the dot stays visible.
- `.markdown-view` scopes document typography so it never leaks into the editor
  chrome, and every color comes from the active theme. The transparency
  checkerboard is theme-derived with no hardcoded color.

## Consequences

- A new token key needs the schema, the applier map, the `@theme` mapping in
  `styles.css`, and both Ködade themes.
- The `styles.css` fallbacks stay hand-copied, but the sync test fails when
  they drift from the theme files.
