# ADR 0026: KödWhisper capture, streaming partials, and model storage

Status: accepted
Date: 2026-11-29

## Context

`src-tauri/src/vox/` records microphone audio, runs whisper, and manages model
downloads. TypeScript decides tiers and features. The comments recorded the
constraints on streaming and on where models live.

## Decision

- The engine stays tier-blind. `initial_prompt` (project vocabulary bias) and
  `streaming` are per-capture options passed from `vox_start`; TypeScript decides
  when to set them, and an absent option means the classic transcribe-on-release
  decode. The vocabulary bias is passed as leading context so whisper favors
  project identifiers over spoken homophones, and it applies to both partial
  and final decodes.
- Streaming partials re-decode the growing buffer on a fixed cadence. The
  cadence is generous by design: each partial re-runs whisper over the whole
  utterance so far, which is why the feature is gated by tier and hardware in
  TypeScript. A buffer shorter than the minimum (16 kHz mono, about 400 ms) is
  not decoded because it is too little audio for a useful hypothesis.
- Partial text is stabilized with LocalAgreement-2: the committed text is the
  longest word-wise common prefix of the two most recent hypotheses. The
  committed prefix only grows, so already shown words never rewrite and the UI
  does not flicker. The function is pure and unit-tested. A partial snapshot
  copies the 16 kHz audio captured so far without consuming the buffer so
  capture continues.
- Partial failures are swallowed: partials are a preview, the authoritative
  decode still happens on stop, and a failed partial never disturbs the
  capture.
- The audio device callback does the minimum in real time: one scalar
  conversion and one lock-free push per sample, with overflow dropped instead
  of blocking the device. Conversion to 16 kHz mono happens off the callback.
  FFT resampling delays the signal, so the resampler pushes zero frames until
  the whole utterance is available and then removes the leading delay and
  padded tail.
- The expert input-device picker lists every input device the host exposes
  (the trait default is empty so test fakes need not implement it). Choosing a
  device by name falls back to the host default if the name is gone, rather than
  failing the capture. Changing the device drops any open stream so the next
  start reopens against the new device. Enumeration can block on some
  platforms, so it runs off the async runtime like the other vox commands.
- The expert storage-location override is an absolute directory the user picks
  through the native dialog. `None` keeps the default `appDataDir/models` root.
  `download::download_model` confines the destination inside the root in both
  cases, so the override has to survive relative paths, empty strings, a root
  that is itself a symlink, trailing separators from the folder picker, and
  Unicode names without breaking the `starts_with(root_canon)` check.

## Consequences

- `actor.rs` tests pin the agreement cases (shared prefix commits, diverging
  tail truncates, no agreement commits nothing, empty previous hypothesis
  commits nothing) and that committed partials are prefixes of the final text.
- `download.rs` tests pin the override inputs above.
