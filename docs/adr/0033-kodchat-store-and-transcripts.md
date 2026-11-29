# ADR 0033: KödChat transcripts, run ownership, and the privacy boundary

Status: accepted
Date: 2026-11-29

## Context

The KödChat store (`src/chat/store.ts`) drives one headless CLI process per turn
and persists each thread's transcript. The transcript is the most sensitive
thing Ködade stores.

## Decision

**Privacy.** Transcript text never leaves the store. The `activity` hooks get
ids and a short reason only, the same contract KödMem and the sidebar have
always had. Transcripts live outside the main persisted document, one file per
thread (`chats/<threadId>.json`), loaded lazily, because a transcript is
unbounded where the main document must stay small and is rewritten on every
change, and because a separate file makes the boundary physical. `src/chat/
working-tree.ts` is a passive summary kept apart from KödPR's review store so
refreshing it cannot change the review pane's scope or carry another project's
totals into the chat; it clears first, so a failed read never leaves an older
positive summary showing.

**Document.** The transcript is versioned separately from the main document, so
a format change never risks the projects document. `chatDocName` derives the document name from the thread id, and Rust validates it again. `parsePersistedThread` degrades a
hand-edited or half-written file to an empty thread and never breaks the pane.
Runtime-only state (streaming flags) is never persisted, and fields added later
(access level, thinking, speed, the conversation boundary, chat-owned Review)
are optional so older transcripts read with the default. Entries are capped per
thread so a runaway agent cannot grow one document without limit. Writes are
debounced and chained so two writes for one thread can never land out of order.

**Run ownership.** A run id is `<threadId>#<turn>` so a late exit from a
cancelled turn cannot be mistaken for the new one. The native process exit is
the only signal that releases ownership: a provider `result` or parser `done`
adds usage and failure details but cannot settle the thread, because a CLI can
emit it while delegated work is still alive. A list snapshot that resolves after
its process exited keeps the exit fact until a newer snapshot omits the id, so
stale data cannot re-adopt it. The store's `patch` ignores a missing thread, because a late
event for a removed thread must not resurrect it.

**Provider and model switches.** A different CLI cannot resume another's session
or run its models and thinking levels, so switching provider starts a fresh
conversation and keeps the readable transcript. Ollama has no native session id,
so a new model starts a fresh client-side conversation the same way
(`conversationId` is the boundary). The chat is local HTTP only and never enters
KödLocal's tool loop.

**Spawn.** The project root is resolved at send time, not copied into the thread,
because projects can be renamed and removed. The review baseline is captured
before spawning, so it is the checkout state the agent actually received. The
first message names the thread, read before it is appended. Ködade's background
prompt (#63) is read fresh at spawn time; absent or null spawns byte-identically
to a build without it, and for Ollama it goes in the system-message slot because
Ollama has no argv. KödMem context failures are non-fatal: chat runs without
memory when the index cannot be read.

**Model discovery.** OpenCode model output is plugin-influenced, so only
bounded, plausible provider/model ids become picker options and therefore argv.
Model ids are host specific: local discovery never fills a remote thread's
picker, and remote OpenCode stays Default-only. The discovery command is
bounded and read-only, with explicit empty stdin so Rust closes the pipe at once.
