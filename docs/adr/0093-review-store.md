# ADR 0093: The KödPR review store

Status: accepted
Date: 2026-11-29

## Context

`src/store/review.ts` drives the review pane for a working tree, a branch, or a
GitHub PR. `src/store/review-gh.ts` parses the two `gh` outputs the diff parser
does not cover. Diff parsing stays in `src/review/parse.ts`, and ranking in
`src/review/rank.ts`. The store takes its git, `gh`, terminal, fs-watch, and
persistence dependencies by injection, like `src/store/harness.ts`.

## Decision

- Scopes. Worktree runs `diff --numstat -z` first and loads each file's diff
  lazily when its row expands. Branch resolves `<merge-base sha>...HEAD` once
  per load (`resolveBranchRange`) and threads it into `numstatArgs` and
  `fileDiffArgs` as one token. A base equal to HEAD gives an empty range, not
  an error. PR loads the whole `gh pr diff` eagerly, so toggling a row needs no
  call. A PR is a remote snapshot, so fs-watch batches skip it.
- Default base candidates are tried in order when `base` is null; the first
  that verifies wins. They are not configurable; pass an explicit base to
  review against something else.
- The worktree numstat diffs against HEAD so staged and unstaged edits to one
  path produce one row.
- Every git and `gh` argv shape must match the Rust allowlist exactly. The PR
  number is stringified digits. Tests pin the exact argv through the mock
  recorders so the contract cannot drift silently.
- A monotonic generation guards the list load and each per-file load. A slower
  stale load never clobbers a newer one, and a file load is dropped if the
  scope, the project, or the row's expanded state changed while it awaited.
  A refresh keeps already-loaded and expanded rows open.
- Reviewed checkmarks are keyed by `reviewScopeKey` and persisted through the
  injected `reviewChecks` dep, which the app document owns. The key uses the
  base ref name and the checked-out branch name, not a merge-base sha, so it
  survives new commits. They reload fresh whenever `load` resolves a new
  `(projectRoot, scope)` identity.
- Line comments are session-local: kept in memory per scope key, never
  persisted, and never sent to GitHub. Switching scope and back keeps each
  scope's list.
- Send-to-agent writes the compiled prompt into one live session's PTY through
  a narrow write sink. It is wrapped in bracketed-paste framing
  (`frameBracketedPaste` from `src/terminal/paste.ts`, via `framePaste`)
  with no trailing newline, so an agent CLI in raw mode inserts it as literal
  text and does not submit it. Diff text is untrusted, so `framePaste` strips C0
  control characters except `\n` and `\t`, and drops `\r`. An interior
  paste-end sequence is therefore unrepresentable.
- A diff over the size cap (about 500 KiB), or a binary file, shows a stat row
  and never mounts an editor.
- The PR header and CI summary are best-effort. A header failure never breaks
  the rendered diff. `gh pr checks` exits non-zero when checks fail, so a
  rejection falls back to the rollup parsed from `pr view`. The parsers in
  `review-gh.ts` return null or an empty summary on malformed input and never
  throw. They match check states case-insensitively because the JSON rollup is
  upper case and the text table is lower case, prefer `conclusion` over
  `state`, and scan every token of a `pr checks` line so column drift does not
  lose the row.
- `openWorktree` opens the requested project's working-tree review and never
  reloads the previously selected project's root. In `openChatReview`, the review
  starts in the registered checkout, but a delegated agent can leave its edits
  in a sibling worktree. When the registered checkout is clean and exactly one
  sibling worktree is dirty, that sibling is selected; any ambiguity or
  unreadable status keeps the captured root. Discovery is best-effort and
  cannot turn a valid working-tree review into an error.

## Consequences

- A new git or `gh` call needs a Rust allowlist entry and a pinned test.
- Bracketed-paste framing lives once, in `src/terminal/paste.ts`; the review
  store and voice insertion both call it.
