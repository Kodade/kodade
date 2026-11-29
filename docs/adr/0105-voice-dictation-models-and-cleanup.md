# ADR 0105: KödWhisper dictation, models, vocabulary, and cleanup

Status: accepted
Date: 2026-11-29

## Context

Dictation turns a held key into text typed into a terminal. The store in
`src/voice/store.ts` drives a pure reducer, native capture, model downloads,
and Pro-only features. The free path must stay byte-identical to raw whisper
output, and a lapsed license must not keep paid behavior alive.

## Decision

**State and races.**

- `src/voice/reducer.ts` is side-effect free. Capture commands, timers, and
  DOM or PTY insertion live in the store. The local key press is not a
  recording acknowledgement: the recording timestamp stays null until the native
  channel reports the microphone capturing.
- Every capture has a generation, so a late native completion or event cannot
  change a newer capture's state.
- Teardown calls are issued before yielding, so a later press cannot get a
  teardown from a failed generation after it has started. If a cancel returns a
  mismatched result, native state is untrustworthy and the engine is released
  too.
- Error and capture-scoped channels are installed per capture. A listener
  created at app boot cannot tell an old `vox://error` from a new press. A
  failed subscription must not stop a capture that otherwise started.
- A partial transcript outside capture is ignored; there is no phase to attach
  it to.

**Pro gating.**

- All Pro behavior is fronted by one injected boolean entitlement, defaulting
  to the app-wide license gate. Tests inject their own. The store never imports
  a verifier. Free-tier behavior is unchanged when entitlements are empty.
- Turbo (`large-v3-turbo`, about 1.6 GB) is Pro (`vox.streaming`). It is
  blocked at three points, because each used to bypass the others: `setModel`
  refuses to select it, the download itself refuses it (a direct store dispatch
  must not skip UI filtering), and `press()` refuses to use an installed one. A
  lapsed license or a hand-edited preferences doc could otherwise keep a paid
  model running. `isProModel` is shared by the settings UI and the store.
- The Pro context (project vocabulary and the focused agent CLI) is resolved
  once in `press()` and reused at stop, so the vocabulary that biased the decode
  is the one cleanup uses. It is resolved only when cleanup or vocabulary is
  entitled; otherwise `captureContext` stays null and no bias or streaming flags
  are passed.
- Streaming partials switch off below a hardware bar even for Pro, using a core
  count check. `navigator.hardwareConcurrency` is the one capability signal
  identical in WKWebView (macOS) and WebView2 (Windows); `deviceMemory` is
  Chromium-only. The turbo and streaming bar is higher than the small.en bar
  because turbo is a 1.6 GB multilingual model and streaming re-decodes a
  growing buffer. `suggestsSmallEnUpgrade` is a pure heuristic with no navigator access.

**Models and preferences** (`src/voice/models.ts`).

- Model SHA-256 values come from the Hugging Face LFS pointer metadata for
  ggerganov/whisper.cpp fetched on 2026-07-14, not from a mutable release page.
- The expert matrix fields are shown only in Settings → Advanced.
- A preference added in 1.3.1 lets the old review-by-default value migrate to
  the one-step flow without erasing a future explicit review opt-in.
- The models directory override is an absolute path used for download and load;
  null keeps the default `appDataDir()/models`. It is passed to every
  path, download, and delete call instead of cached, because the store is the
  source of truth and the value can change between calls. Changing it releases
  the engine, then moves each catalog model's file from the old root to the new
  one (`vox_relocate_model`: rename, or copy then delete across volumes) and
  rescans: a model is installed at the new location only if its file there
  passes the catalog SHA-256, which also picks up models already present. A
  model that fails to move stays at the old path, is not marked installed, and
  the failure is reported. Moving is automatic rather than offered, because
  keeping multi-gigabyte copies at a location the app no longer reads is never
  what the user wants. The input device override
  falls back silently in Rust if the device has disappeared.
- A missing file is exactly when model metadata must be forgotten.
- If the user's shortcut override for dictation collides with command mode, the
  dictation binding wins and command mode is discarded. Overrides must use
  `Mod` so they survive the terminal-focus shortcut gate.

**Vocabulary** (`src/voice/vocabulary/`).

- `harvest` is a pure function over a repo file listing, package names, and user
  terms. The store hands it a listing and gets a `Vocabulary`. User terms lead,
  are never filtered, and sit outside the cap.
- Harvested terms are capped because whisper's prompt window is small and a few
  hundred terms already exceed an `initial_prompt`. It never truncates
  mid-term.
- Only identifiers whisper is likely to get wrong are kept: mixed case, a digit,
  or a code separator. Common lowercase stems are dropped, but the full code
  file name ("reducer dot ts") is biased. Source-ish extensions only; noise
  directories skip the whole path; scopes are stripped from package names.
- `buildInitialPrompt` makes a comma-separated list with a short lead-in so the
  terms read as vocabulary. It is capped near 600 characters, a deterministic
  proxy for whisper's roughly 224-token window that avoids a tokenizer.

**Cleanup pipeline** (`src/voice/cleanup/pipeline.ts`). The pipeline is
deterministic and side-effect free, with no LLM: `(raw, {vocabulary, provider})
→ cleanText`. Free tier never calls it. Order matters: whitespace, then
self-corrections and fillers, then slash-commands, identifier repair, spoken
symbols, and finally spacing and casing, so the text is what the user meant
before it is expanded.

- A correction cue ("no wait", "scratch that") cuts back to the start of the
  current sentence, scanning left to right so the last correction wins. A cue
  matches on word boundaries only ("the pia**no wait**s" is not a cue) and not
  after a determiner, which marks a noun phrase ("open the scratch that
  folder"). This fixed a real false positive.
- "actually" is stripped only as a leading discourse marker.
- Slash-command expansion ("slash plan" to `/plan`) applies only for providers
  whose REPL takes slash commands.
- Identifier repair matches a term's spoken words (camelCase and separators
  split), tolerates spoken connectors ("dot", "underscore", "dash"), prefers the
  longest term, and only touches multi-component identifiers, since replacing
  lone words is too eager.
- Spoken symbols use unambiguous, mostly multi-word forms, longest first.
- Capitalization skips words that already contain an internal capital.
- Cleanup can empty an all-filler utterance, so the store re-checks for empty.

**Insertion** (`src/voice/insertion.ts`).

- Dictation is a single unsent paste. The terminator is never added: Enter
  stays the user's decision. Without bracketed paste a raw LF would submit the
  line, so interior newlines become spaces.
- Control characters are stripped before framing. CR and LF are kept for the
  newline step; every other C0 control, especially ESC, is removed so a
  transcript cannot close the bracketed-paste frame (`\x1b[201~`) or inject an
  escape sequence.
- DECSET 2004 is queried at write time, not snapshotted, because it can change
  during transcription.
- App fields get an `input` event so controlled React fields see the value.
- Permission denied is detected by the phrase `friendlyError()` produces
  ("microphone access"), the same on macOS and Windows.

## Consequences

- Free-tier output is the trimmed raw transcript.
- A new Pro feature adds a gate in the store and a test with an injected
  entitlement, and must be checked at every path that can reach it.
