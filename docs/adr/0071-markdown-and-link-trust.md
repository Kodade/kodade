# ADR 0071: Markdown and link trust boundaries

Status: accepted
Date: 2026-11-29

## Context

Project Markdown and chat output are untrusted content. The rules below lived
in comments in `src/markdown/`.

## Decision

- Markdown is content, not an HTML escape hatch (`src/markdown/render.ts`). Raw
  tags stay text. markdown-it renders CommonMark and tables, and DOMPurify is
  the final safety boundary before output reaches React's HTML insertion point.
- The renderer keeps a stable block wrapper. Without it, browsers and
  happy-dom repair a top-level table by dropping the table element during
  sanitization.
- Images in project Markdown are network-capable content. The renderer emits a
  link chip, not an `<img>`, so opening a file never fetches a remote URL,
  including a service bound to localhost. The shared link-click path opens
  only absolute http and https URLs after an explicit click.
- Only KödChat turns issue and PR references into GitHub affordances. Project
  Markdown stays ordinary Markdown.
- `src/markdown/links.ts` mirrors Rust's allowlist so invalid or relative links
  never invoke the opener. Rust repeats the validation because the frontend is
  not a boundary.
- The link gate reads the literal attribute, not `HTMLAnchorElement.href`. The
  property resolves a relative or fragment link against the app or dev-server
  URL before the allowlist sees it.
- `file://` is refused. macOS `open` on a file URL can launch the target (an
  app or an installer), and no document click gets that power.
- `src/main.tsx` bundles the brand fonts (Latin subset, weights 400 and 700,
  about 40KB woff2) and self-hosts them. There is no network access at runtime.

## Consequences

- A change to the allowlist must land in TypeScript and Rust together.
- Tests in `src/markdown/links.test.ts` pin the `file://` refusal and the
  literal-attribute read.
