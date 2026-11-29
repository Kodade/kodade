# ADR 0130: KödLocal token budget is a conservative class-weighted estimate

Status: accepted
Date: 2026-11-29

## Context

`estimateTokens` in `src/local/context.ts` sizes the harness, pinned goal,
KödMem context, and history against the model's context window. It counted four
UTF-16 characters per token whatever the text, which undercounts code
(punctuation tokenizes densely) and CJK text and emoji (one or more tokens per
character) and so let a prompt overrun the window. Issue #150 asked for the
model's own tokenizer and for model-written summaries of elided turns.

## Decision

- The budget stays a deterministic estimate computed in TypeScript, but it
  weights each code point by class, in quarter-tokens: letters, digits, and
  whitespace cost 1; ASCII punctuation and symbols cost 2; other BMP characters
  cost 4; astral characters cost 8. Plain ASCII prose keeps the four-per-token
  rate. Code and non-Latin text now count high instead of low.
- Truncating KödMem context uses the same weights, so a truncated block never
  estimates above the room it was given.
- Exact counting is not adopted. modeld serves two engines (llama and an MLX
  sidecar) and any OpenAI-compatible endpoint, and none exposes a token-count
  call. Adding one means a new route in both engines and a round trip on every
  assembly, which is out of proportion for a safety bound that already carries
  a response reserve and a margin. Revisit when modeld grows a count route.
- Elided turns are already summarized by the model and checkpointed to KödMem
  (`offloadElidedTurns`); they are dropped only when KödMem is unavailable.

## Consequences

- The estimate errs high for code and CJK, so those sessions elide earlier than
  an exact count would.
- `src/local/context.test.ts` pins the ASCII rate, the CJK and emoji floor, the
  code over-estimate, and that truncation respects the estimate.
