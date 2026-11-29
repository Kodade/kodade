# ADR 0065: Inference transport and KödLocal context

Status: accepted
Date: 2026-11-29

## Context

Public chat providers and KödLocal share one OpenAI-compatible transport, but
only KödLocal has a tool loop, harness context, and KödMem memory.

## Decision

- `src/inference/backend.ts` is provider-neutral: types and the HTTP transport
  only. Product identity, settings, tool loops, and feature gates stay out of
  it, so public providers never couple to KödLocal naming.
  `src/local/backend.ts` re-exports it for older imports.
- Reasoning can stream separately from visible content (Ollama does), and the
  transport keeps it generic so chat-only providers reuse it. modeld puts
  measured decode speed on its final streaming delta so terminal and manager
  views show a measurement, not a guess.
- The local agent loop (`src/local/agent.ts`) has a fixed six-turn tool
  ceiling that callers may narrow but never raise. Tool definitions may be a
  subset of the fixed M14e set, but `answer` must stay. Checkpoint summaries
  have their own bound so they cannot stall the loop. After KödMCP's first
  failure, or without KödMCP, the session keeps the bounded M14e fallback.
  Weak local models may answer in plain text, which is accepted as a
  best-effort response.
- Context assembly (`src/local/context.ts`): the harness and the first user
  goal are pinned and non-negotiable. KödMem context is useful but yields its
  budget first, gets only what remains after harness, goal, and recent turns,
  and is truncated before local history is evicted. Only complete earlier
  turns are checkpointed and removed; active-turn and repair messages are
  never part of the elided prefix, so a half-generated fragment cannot be
  checkpointed. Token counts are a conservative class-weighted estimate, not a
  tokenizer count (ADR 0130).
- The harness for the local agent (`src/local/harness.ts`) assembles the same
  AGENTS.md and enabled skill artifacts the matrix scans. A project-scope skill
  with the same name replaces the global one. Only Codex's global skills root
  is exposed today, but the precedence is explicit so widening locations
  cannot change it.
- `src/local/checkpointGuard.ts` hashes with FNV-1a. A collision only replaces a
  draft with the safe generic checkpoint, and the hash avoids retaining raw
  file-derived shingles.
- File-type icon tints (`src/icons/file-icons.tsx`) are theme-derived CSS
  variables. Neutral categories (generic, document, lockfile) stay on
  `currentColor` to keep a quiet tree, and a fallback keeps icons legible when a
  variable is unset (headless tests, first frame).

## Consequences

- Features that need tool loops or memory build on `src/local/`; features that
  only need a chat stream build on `src/inference/`.
