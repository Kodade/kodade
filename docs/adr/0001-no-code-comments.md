# ADR 0001: No code comments

Status: accepted
Date: 2026-11-29

## Context

Most comments in Ködade repeated the code, described an earlier version of it,
or excused a shortcut that later code copied. The few that recorded a real
decision were hard to find and drifted from the code they described.

## Decision

Code carries no comments. A reason goes into a name, a type, a test, or an ADR
in `docs/adr/`.

`node scripts/lint-comments.mjs` runs in the Quality
workflow over Rust, TypeScript, JavaScript, CSS, HTML, YAML, and TOML outside
`docs/`. It is a ratchet:

- `scripts/comment-baseline.json` caps each file at its current count. A file
  missing from the baseline is capped at zero, so new files stay clean.
- The check fails when a file goes over its cap, and also when it drops below
  it, until `node scripts/lint-comments.mjs --update` records the lower number.
- `--update` never raises a cap.

Allowed, because a tool reads them: `# vN` tags after pinned action SHAs,
`@ts-expect-error`, `@ts-ignore`, `@ts-nocheck`, `/// <reference>`, a
`// @vitest-environment <name>` pragma, and a first-line shebang. ESLint
pragmas are not allowed; the repository has no ESLint.

Rust `///` and `//!` docs and `// SAFETY:` notes are comments too. Unsafe
invariants live in an ADR that names the function they guard.

The `delete-comment` skill (`.agents/skills/delete-comment/`) repeats the
cleanup: classify each comment as tautology, stale, excuse, or decision record;
delete the first three, file an issue per excuse, and move decision records
into an ADR.

## Consequences

- New comments fail CI. Removing one needs a baseline update in the same
  change, so the count only goes down.
- `docs/` and Markdown are prose and are not scanned.
- The lexer in `scripts/lint-comments.mjs` is ours, because TypeScript 7 ships
  no JavaScript compiler API. `scripts/lint-comments.test.mjs` covers strings,
  templates, regex literals, JSX, and Rust raw strings and lifetimes.
