# ADR 0100: Terminal sessions, registry, and PTY input

Status: accepted
Date: 2026-11-29

## Context

Terminals hold a running shell and its scrollback. React remounts, project
switches, fast shell exits, and file drops all reach the same PTY from
different directions. The rules below were previously explained in comments in
`src/terminal/`.

## Decision

**Registry owns terminals.** `src/terminal/registry.ts` keeps every live
terminal (xterm, PTY session, host DOM node). xterm cannot be reparented or
rebuilt without losing scrollback and the running process, so hosts stay in the
DOM and are shown or hidden. React components are thin views that call `sync()`
and never own a terminal. The terminal factory is injected so open-once,
close-once, and show-only-active behavior tests without xterm.

- `setTheme` mutates `xterm.options.theme` in place, so a live re-theme keeps
  scrollback and the process. The registry remembers the theme so terminals
  opened later start in it.
- `close` deletes the entry before disposing, so a re-entrant close is a no-op.
  Disposing kills the process group.
- `containsNode` lets the shortcut dispatcher decide whether focus is in a
  terminal. In a terminal only app chords fire; everything else goes to the shell.
- `SessionRegistry.write` (programmatic commands such as provider launches)
  rejects when the session is gone so the UI can show an inline error.
  `paste` (file drops) behaves like user input: it queues while the shell
  starts and treats an already-gone session as a no-op.
- `open` is a no-op for an id that already exists. `sync` attaches every host
  into the container idempotently, shows the listed ids, and focuses the required active id (or none when it is null). Hidden hosts keep
  `display: none` but stay in the DOM so their shells run on.

**Session state machine.** `TerminalSession` in `src/terminal/session.ts` moves
`new → starting → live → exited | disposed`.

- Startup and teardown are cancellation-safe. React StrictMode mounts,
  unmounts, and remounts; a stale mount's kill or exit must never land on a
  newer session, and each mount uses a fresh id.
- `start()` re-checks `disposed` after every await. A dispose that races a
  pending spawn kills the PTY the spawn just created.
- A failed spawn marks the session exited and calls the exit listener with a
  null code, so the UI treats it like any dead shell.
- Input typed during startup is queued in order and drained before the session
  goes live, so a fresh keystroke never overtakes queued input. The newest
  resize seen during startup is replayed. A resize failure there is benign
  because the ResizeObserver right-sizes again.
- `input` and `resize` never reject: a keystroke or resize racing natural exit
  is not an error. Only a "no such pty" error is swallowed; anything else is
  logged. `write` for programmatic commands does reject, so the launch surface
  can report failure.
- Kill tolerates "already dead" errors from the backend.
- PTY output stays raw bytes end to end, so multibyte UTF-8 and escape
  sequences split across chunks stay intact. xterm decodes them itself
  (`src/terminal/base64.ts`).
- Activity callbacks receive only the session id when bytes arrive, never the
  decoded text. Raw terminal output is not copied into the activity model.

**xterm factory** (`src/terminal/xterm-factory.ts`).

- Hosts are created detached and the registry attaches them, so the renderer
  attach and first fit wait until the host has real size. A zero-size host
  (detached or `display: none`) is skipped, fits are coalesced into one
  `requestAnimationFrame`, and the WebGL renderer attaches on the first real
  layout so it never initializes at 0x0.
- After the bundled mono face loads, the factory calls `forceFontRemeasure`
  (`src/terminal/font-remeasure.ts`), then refits and resizes the PTY. xterm
  snapshots cell metrics at `open()`, and a cold launch can beat the font.
  xterm's option setter skips unchanged values, so re-assigning the same
  `fontFamily` does nothing; the helper sets a different family and then
  restores the real one, which fires two change events and rebuilds the glyph
  atlas. Its test uses a setter that skips unchanged values.
- App chords (`Mod+T/S`, session and project switching) bubble to the window
  dispatcher by returning false from xterm's key handler, but only for the
  exact combos in the shortcut table. The shell owns every other key.
- Cmd-click (Ctrl elsewhere) on a printed URL opens it in the system browser
  through Rust and only for `http`/`https`; Rust validates again
  (`src/terminal/web-links.ts`, `isAllowedExternalUrl`). A plain click keeps
  focus and selection behavior.
- Bracketed-paste mode (DECSET 2004) is read live at write time, because the
  mode can change while speech is being transcribed (see ADR 0105).
- WebGL is tried first and xterm's default renderer is the fallback, including
  after a GPU context loss at runtime (`src/terminal/renderer.ts`).

**File drops** (`src/terminal/drop-target.ts`, `src/terminal/paste.ts`).

- `TerminalPane` owns the drop registration because it owns the DOM region.
- Tauri types drop positions as physical, but macOS delivers logical points
  from WKWebView while Windows delivers physical pixels. Only non-macOS
  positions are converted before the CSS-pixel `DOMRect` test.
- Paths with control characters are dropped entirely. Quoting cannot contain
  them: the tty layer acts on `^C` and newline before the shell parses quotes,
  so a hostile filename could end the line and run what follows.
- Paths containing `%` or `!` are dropped for cmd, which expands `%NAME%` and
  delayed-expansion `!NAME!` even inside double quotes; their meaning would
  depend on the user's cmd settings.

## Consequences

- Sessions survive project switches, and live re-theme costs no restart.
- Callers can rely on `TerminalSession.input`/`resize` never throwing and on
  `write` throwing when the PTY is gone.
- A change to the start sequence in `TerminalSession.start` must keep the
  disposed re-checks after each await.
