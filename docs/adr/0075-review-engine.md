# ADR 0075: Review engine parsing and ranking

Status: accepted
Date: 2026-11-29

## Context

The KödPR review engine in `src/review/` turns raw git output into a typed
model and ranks it. Its guarantees were comments at the top of each module.

## Decision

- Parsers in `src/review/parse.ts` are pure text-in, typed-data-out. They never
  throw on malformed input. A bad record is skipped and added to `warnings`, so
  the rest of the parse still succeeds (`src/review/model.ts` types the
  warnings).
- Diff text splits on `\n` only, never `\r\n`, so CRLF source lines keep their
  trailing `\r` and byte content is preserved exactly.
- `src/review/rank.ts` uses transparent local heuristics only: no IO and no
  model calls. "Why did this rank here" is always answerable from `reasons`.
  Hunk density and new-file detection fire only when hunk data exists, since a
  numstat summary has churn counts alone.
- Security-sensitive path fragments rank as risky however small the diff
  looks, because a one-line change to an allowlist or a guard can matter more
  than a large refactor.
- `src/review/prompt.ts` compiles comments into a read-only handoff. Comments
  never mutate files. The prompt quotes the relevant diff excerpt so the agent
  has exact context.

## Consequences

- A new parser must record a warning instead of throwing.
- A new ranking rule adds a `reason` string so the ranking stays explainable.
