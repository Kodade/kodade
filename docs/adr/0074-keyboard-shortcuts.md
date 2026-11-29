# ADR 0074: Keyboard shortcuts and shell focus

Status: accepted
Date: 2026-11-29

## Context

App shortcuts share the window with xterm and CodeMirror. The rules for who
owns a key were comments in `src/shortcuts/`.

## Decision

- `src/shortcuts/bindings.ts` is the single source of truth for app shortcuts.
  The keydown dispatcher and the UI (tooltips, the shortcuts popover) both read
  its table, so no key combo is written twice. Handlers reach the stores
  through an injected `ShortcutActions`, which keeps the dispatcher headless
  testable.
- A combo is "Mod-first" like CodeMirror: modifiers in the fixed order Mod,
  Alt, Ctrl, Shift, then the key, for example `Mod-Shift-]`. `Mod` is Cmd on
  macOS and Ctrl elsewhere. `src/shortcuts/match.ts` holds the pure matching.
- Matching is exact on modifiers. A partial press never matches, and a combo
  that needs Ctrl cannot also be a `Mod` combo, since `Mod` consumes Ctrl off
  macOS.
- Shifted punctuation changes `event.key` (`⌘⇧]` reports `}` on a US layout),
  so bracket combos also match on the layout-independent `event.code`.
- Held keys repeat. App chords fire once per physical press so a held `⌘T`
  never spawns a session per repeat.
- The dispatcher listens in the capture phase so it can take app chords before
  xterm or CodeMirror see them. While a terminal has focus, only `Mod` chords
  match, and bare keys and Ctrl combos stay with the shell. `interception.ts`
  applies the same rule to xterm: it releases only exact app-owned `Mod`
  chords, and shell controls such as Ctrl+C and Ctrl+Z remain terminal input.
- `Mod-w` closes the active editor tab. It is an app chord so it still fires
  with a terminal focused, where Cmd+W would otherwise close the window. Ctrl-Tab
  and Ctrl-Shift-Tab cycle tabs. They are explicit-Ctrl chords, so the
  terminal-focus gate lets the shell keep them, and they act only when the
  editor or tree owns focus.
- Save defers to CodeMirror's own `Mod-s` keymap when the editor has focus. The
  dispatcher bails and the event flows on untouched, so save never double-fires.
- Hold-to-talk release must match the physical key that started the capture.
  Re-reading the current combo breaks when Shift lifts before punctuation or
  the binding changes while the key is held. A held shortcut has no keyup when
  the app loses focus, so the store turns that into a native cancel.
- A separate hold-to-talk key puts KödWhisper capture in command mode. The mode
  is explicit, never guessed. Voice preferences store the two hold-to-talk
  choices, and the declarative table stays the default source.
- Platform detection falls back to non-Mac when `navigator` is absent, because
  Ctrl labels stay readable everywhere.

## Consequences

- A new app chord goes in the binding table with its action id, and it needs a
  match test for the terminal-focus gate.
