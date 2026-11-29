# ADR 0111: Changed-this-session flags for pre-hydration settings

Status: accepted
Date: 2026-11-29

## Context

`hydrate` merges the saved document into a store that may already have changed
(ADR 0090). For most settings it treats "equals the default" as "untouched", so
a change made before the disk read finished that set a setting back to its
default lost to a saved document that disagreed (#131).

## Decision

- A setting whose default is a valid, user-reachable choice carries a
  changed-this-session flag in the store closure. Its setter sets the flag before
  the equal-value early return, so a click that matches the current value still
  counts. `hydrate` keeps the store value when the flag is set and takes the
  document value otherwise.
- The background prompt settings, `ambientPromptEnabled` and
  `ambientPromptOverride`, use this rule. Turning the prompt back on or clearing
  the override before hydration wins over a saved `false` or saved override.
- Other settings keep the compare-to-default rule until a case like #131 shows up
  for them. A flag per setting is cheap, but each one needs a test.

## Consequences

- A new setting that can be reset to its default before hydration gets a flag
  and a pre-hydration test beside the ambient ones in `projects.test.ts`.
