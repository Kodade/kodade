# ADR 0104: KödWhisper voice commands and the confirm guard

Status: accepted
Date: 2026-11-29

## Context

Voice commands (KödWhisper Pro) turn speech into app actions. A mis-heard or
adversarial utterance such as "delete the project" must never act, and "send"
types a carriage return into a live agent REPL.

## Decision

**Closed grammar** (`src/voice/commands/grammar.ts`). `parseVoiceCommand` is a pure,
total function from a final transcript (plus minimal app context) to a command
or a `dictation` fall-through. It never throws and never guesses. There is no
LLM and no separate command engine.

- The transcript is normalized (lowercased, non-alphanumerics dropped, runs of
  whitespace collapsed), then matched against anchored `^…$` patterns. This
  makes matching case and punctuation tolerant but exact on the action.
- There is no substring or partial matching: "send the file to bob" is not
  "send". A near-miss falls through to dictation.
- `delete` and `remove` are intentionally not triggers.
- A new verb is added to the grammar and gated and guarded in the store, never
  inferred. Spoken indexes accept digits and number words; anything else
  (such as the mis-hearing "terminal to") falls through.
- "New terminal" is matched before "switch to terminal N", so a bare "new
  terminal" cannot read as a switch.
- The grammar only classifies. The store owns the confirm guard, the
  entitlement re-check, and execution. The `AppContext` is reserved for
  validating targets against live state; the executor independently
  no-ops on an out-of-range terminal.
- The user-facing command reference lives next to the grammar so the two do not
  drift, and a test parses every example.

**Confirm guard** (`src/voice/store.ts`, `src/voice/VoiceControls.tsx`).

- A submitting command (`send`) never auto-fires, whatever the auto-confirm
  preference. It is the highest-risk verb. Abort commands touch no app or repo
  state, so they run immediately. Other state-changing commands confirm by
  default and skip the prompt only when `commandAutoConfirm` is on.
- Command mode is double-gated: `captureMode` becomes `command` only when
  `vox.commands` is entitled and the command actions are wired, and the store
  re-checks entitlement when it executes. Without either, the press becomes
  ordinary dictation and no grammar runs.
- The command actions are injected and map one to one onto existing app actions
  (the same ones behind shortcuts and the sidebar). Voice never invents a
  parallel path, so it inherits every guard those actions enforce. Submit goes
  through the app's PTY write path, never a synthesized key.
- The confirm popover scopes Enter to focus (`isSafeConfirmKey`): Enter counts
  only when the popover or a child holds focus, or when the key target is not
  an element that already owns Enter (a text input, a textarea including the
  xterm helper, or contenteditable). A global Enter listener once let any Enter
  anywhere in the app run a pending command.
- A click or tap outside dismisses (cancel, never confirm), and an unanswered
  pending command cancels after `COMMAND_CONFIRM_TIMEOUT_MS`. The review
  popover for dictation follows the same Enter scoping and outside-click rule.
- `cancelCapture` is the abandonment path the shortcut dispatcher fires on
  window blur and tab hidden. It also cancels a pending command confirm. Without
  that, a pending "send" survived losing focus and ran on the next unrelated
  Enter once focus returned. `store.commands.test.ts` pins this regression.
- A second press during a pending confirm does not start a capture; `press()`
  re-arms only from `idle` or `error`.
- The mode indicator makes a command capture visible: it dictates nothing and
  runs a guarded action on release. The `mode` field of the reducer is that
  honest signal.

## Consequences

- Adding a verb touches the grammar, the reference, the store executor, and the
  guard policy together.
- The grammar tests include adversarial utterances that must stay dictation.
