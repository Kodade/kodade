---
name: delete-comment
description: Classify and delete code comments in Ködade, file an issue for each one that excused a hack, move real decisions into an ADR, and tighten the comment ratchet. Use for '/delete-comment', 'delete comments in <path>', 'burn down the comment baseline', or when scripts/lint-comments.mjs fails on an existing file.
---

# Delete comments

ADR 0001 (`docs/adr/0001-no-code-comments.md`) bans code comments.
`node scripts/lint-comments.mjs` holds every file at or below its count in
`scripts/comment-baseline.json`. This skill lowers it.

## 1. Pick the scope

- Given paths: use them.
- Given nothing: take the highest counts in `scripts/comment-baseline.json`,
  about 1,000 comments, so one PR stays reviewable.

List them: `node scripts/lint-comments.mjs --list <file>...`

## 2. Classify every comment

Read each comment with the code around it and give it exactly one class:

| class | test | action |
|---|---|---|
| Tautology | Says what the code already says: names, types, `/// Returns the id`, section banners, commented-out code. | Delete. |
| Stale | Describes an earlier version, a removed field, a finished TODO, an issue or doc that no longer matches, an ESLint pragma (there is no ESLint), or "for now / compatibility" with nothing left to be compatible with. | Delete. |
| Excuse | Explains why the code is wrong, partial, duplicated, slow, or worked around: "hack", "workaround", "for now", "until", "best effort", "temporary", "we silently", a second copy kept in sync by hand. | Delete, and file an issue (step 4). |
| Decision record | States a non-obvious reason that is still true: an invariant, a `SAFETY:` contract, an ordering rule, a platform quirk, a contract with persisted data or another process, a deliberate trade-off. Check it against the code first; if it is false, it is Stale. | Delete, and move it to an ADR (step 3). |

A comment that is both an excuse and a decision is an Excuse. Keep a comment
only when a tool reads it (the allowed list in ADR 0001).

Do not rename, refactor, or fix code while deleting; the issue carries the
fix. Remove the blank line a deleted comment leaves only where `cargo fmt` or
the file's style needs it.

## 3. Move decision records into ADRs

Group records by topic (PTY lifecycle, config guard, store persistence, and so
on). Add to the ADR in `docs/adr/` that already covers the topic, or write
`docs/adr/NNNN-<slug>.md` with the next free number in the format of ADR 0001
(Status, Date, Context, Decision, Consequences). Cite the file and symbol each
decision applies to, never line numbers. If a doc in `docs/` already states
the decision, point to it instead of copying it. List each new ADR in
`docs/adr/README.md`.

## 4. File one issue per excuse

Group excuses that describe the same shortcut. Search open issues first
(`gh issue list -R Kodade/kodade --label comment-excuse --state all`) so you do
not file a duplicate. For each, open an issue on Kodade/kodade with the label
`comment-excuse`: title `<area>: <the hack, in plain words>`, body with the
file and symbol, the deleted comment quoted, the right fix, and "Found by
/delete-comment." Write the body to a file and pass `--body-file`.

## 5. Tighten and verify

```bash
node scripts/lint-comments.mjs --update
node scripts/lint-comments.mjs
pnpm typecheck && pnpm test && pnpm test:public
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo check --manifest-path src-tauri/Cargo.toml --all-targets
```

Run the Rust checks only when Rust files changed. Commit with a DCO sign-off
(`git commit -s`) as `refactor: delete comments in <area>`, with the ADRs and
baseline in the same commit. The PR body lists the count per class, the ADRs
written, and the issues filed.
