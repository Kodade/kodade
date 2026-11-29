# ADR 0041: Editor, diff, and review panes

Status: accepted
Date: 2026-11-29

## Context

`EditorPane`, `DiffView`, `ReviewPane`, and `FileTreePane` wrap CodeMirror and
the files and review stores. Several rules about who owns state, what is
sanitized, and what is gated were only written in comments.

## Decision

Editor:

- The files store owns the dirty, save, and conflict state machine. `EditorPane`
  is a thin view: edits flow up through an update listener to `setBuffer`, and
  external buffer changes (reload, keep mine, auto-reload) are pushed back into
  the view in a transaction carrying an annotation, so the listener does not
  echo them as user edits.
- Mod+S is a local keymap binding. The global shortcut dispatcher
  (`src/shortcuts/dispatcher.ts`) defers save to it while the editor has focus,
  so a save never fires twice.
- The view is rebuilt only when `selectedPath` changes, never on content, so
  typing does not tear it down. The theme lives in its own compartment and
  reconfigures live. Language grammars load lazily by extension. The editor is
  constrained to the pane so the scroller, not the page, scrolls.
- A `ResizeObserver` on the host calls `requestMeasure()`, because a flex or
  panel resize does not always make CodeMirror re-measure. The Markdown view
  hides CodeMirror with `display: none` instead of unmounting it, to keep
  history, selection, and scroll. A hidden host reports zero size, so the editor
  remeasures when it becomes visible.
- A file that changed on disk under unsaved edits shows an inline banner. There
  is no modal; the user picks reload or keep. A failed save never loses the
  buffer.

Markup safety:

- `renderMarkdown` disables raw HTML (markdown-it `html: false`) and then runs
  DOMPurify. `ChatTranscript` and the editor's Markdown preview share that
  boundary. SVG stays an inert image resource and its markup is never inserted
  into the DOM.

Diff:

- `DiffView` mounts one read-only editor per expanded file in unified mode and
  two in split mode. Add and delete tints mix the derived `--kd-success` and
  `--kd-error` tokens with `color-mix`, which stays legible in light and dark
  without new theme tokens.
- Comment UI exists only when `ReviewPane` passes line-comment wiring. Without
  it (free tier, or a scope with no send-to-agent) the diff-only path is
  unchanged. Only added or deleted lines are offered for comments, because
  commenting on unchanged context is not the workflow.

Review:

- Free is the working-tree, numstat-first list in file order. Pro
  (`kodpr.branch`) adds the branch scope, risk ranking, and per-file reviewed
  marks persisted per project and scope. PR scope, comments, and send-to-agent
  are gated separately. Locked features are hidden, not shown disabled, and the
  footer names what is locked.
- Ranking runs when a branch or PR scope is active or the session is Pro.
  Commenting is wired in whenever send-to-agent is entitled, because comments
  only matter as input to a fix prompt.
- The PR header strip is best effort: it shows when at least one of `pr view`
  and `pr checks` loaded. The send control appears once the scope has comments
  and pastes the compiled fix prompt into the chosen live session, typed but
  unsent. A write failure shows inline.
- `ReviewFile` carries everything `NumstatEntry` needs. `rankFiles` reads only
  numstat-shaped fields and works without hunk data.

File tree:

- With a filter active, a node stays visible if its own name matches or any
  descendant does, so the path to a hit is navigable. Matching directories are
  force-expanded.

## Consequences

- Moving state into `EditorPane` or rebuilding the view per keystroke would
  break undo history and the save path.
- Any new rendered HTML must go through `renderMarkdown` or an equivalent
  sanitizer.
