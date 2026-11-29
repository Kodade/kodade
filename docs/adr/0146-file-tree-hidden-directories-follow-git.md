# ADR 0146: File tree hidden directories follow git

Status: accepted
Date: 2026-11-29

## Context

The Files pane and its watcher skipped five directory names everywhere:
`.git`, `node_modules`, `target`, `dist`, and `build`. A project that keeps
real source in `build/` or `target/` lost it from the tree, and heavy
directories outside the list (`.venv`, `.next`, `Pods`) flooded it.

## Decision

Inside a git repository the repository decides. `fs::list_dir` and the filtered
watcher find the nearest ancestor holding `.git`, then hide a directory only
when git would ignore it: nested `.gitignore` files from the directory's parent
up to the repository root (deeper files win, negations apply), then
`.git/info/exclude`, then the user's global excludes file. `.git` itself is
always hidden. The `ignore` crate parses the rules, because gitignore
semantics (anchoring, `**`, negation, directory-only patterns) are too subtle
to reimplement.

Outside a repository there is no signal, so the old five names remain the
default (`UNVERSIONED_IGNORED_DIRS`).

Only directories are hidden. An ignored file such as `.env` stays visible,
because hiding it would surprise the person editing it.

No user setting is added. The project's own `.gitignore` is the setting, and
it is already shared with the team.

## Consequences

- A repository that does not ignore `node_modules` shows it. That matches
  `git status`.
- Rules are read on each listing and cached per watcher; a `.gitignore` or
  `.git/info/exclude` change clears the watcher cache.
- KödWork's own scan (`kodwork.rs`) keeps its separate list; it is not the
  Files pane.
- The `ignore` crate and its `globset` dependency join the license bundle.
