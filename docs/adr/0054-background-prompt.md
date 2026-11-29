# ADR 0054: Ködade background prompt (ambient)

Status: accepted
Date: 2026-11-29

## Context

Agents Ködade launches get a short note about the environment they run in
(`src/harness/ambient.ts`). The user can edit or disable it.

## Decision

- The note is injected only in the spawn path (`agents/engine.ts`). It is never
  written to `CLAUDE.md`, `AGENTS.md`, or another instruction file, because
  those belong to the user's project and would follow the same CLIs into a plain
  terminal session where the note is false.
- `DEFAULT_AMBIENT_PROMPT` is the single source of truth; the settings
  textarea shows it verbatim when there is no override.
- An override is a system prompt for every run, so it is trimmed and capped like
  any persisted free-text field: long enough for a house style, short enough
  not to eat a context window. An empty or whitespace-only override means no
  override, not no prompt; the separate enabled flag turns it off, and then the
  spawn is byte-identical to a build without this feature.

## Consequences

- Plain terminals never see the note.
