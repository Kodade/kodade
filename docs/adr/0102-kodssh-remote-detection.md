# ADR 0102: KödSSH host list and remote CLI detection

Status: accepted
Date: 2026-11-29

## Context

`src/store/ssh.ts` builds the SSH host list from `~/.ssh/config` and probes
pinned remotes for agent CLIs. Remotes can be slow, non-POSIX, or hostile, and
probes can overlap.

## Decision

**Store shape.** The store is a vanilla Zustand factory with injected deps,
like the harness store (`src/store/harness.ts`). `init()` detects the user's
ssh binary, reads `~/.ssh/config`, follows `Include` directives, and parses
with the pure `src/ssh/config.ts`. Detection state is runtime only and never
persisted. Every remote call has a visible pending, failed, or ready state: a
slow or non-POSIX remote shows "failed", never a hang or a crash.

**Config reading.**

- `Include` recursion is bounded by `MAX_INCLUDE_DEPTH` (five). A cyclical
  chain must not hang the store, and five covers a main file plus a handful of
  `conf.d` fragments. Visited files are deduped by path; the main config uses
  `MAIN_CONFIG_KEY` because its `path` is undefined.
- Only a simple trailing glob is expanded: `<dir>/*` or `<dir>/*<suffix>`
  (what 1Password and OrbStack write), through the guarded `ssh_list_dir`.
  Other shapes (a wildcard mid-path, `?` globs) are skipped, matching the
  parser's conservative posture; those hosts still work by ad-hoc entry.
- The first occurrence of an alias wins, as in `config.ts`. A missing file at
  any depth contributes no hosts. Only the main config's own read failure
  becomes a store error; a rejected include (outside `~/.ssh`, permission
  denied) is skipped so one bad `Include` cannot blank the host list.
- Calling `init()` again starts from a clean slate, so it doubles as refresh.

**Detection** (`detectTarget`).

- The probed CLIs come from the provider catalog, so adding a provider extends
  remote detection.
- Each probe is `command -v <bin>` through `ssh_exec` with a per-probe timeout
  (`PROBE_TIMEOUT_MS`, overridable in tests). Rust kills the child at that
  bound. Exit 0 with a path means ready; anything else (non-zero exit, a
  rejected or timed-out call) is a clean "failed" and never a throw.
- The host is validated once up front. An invalid host fails every provider
  without a round trip, though Rust would reject it too.
- Every provider starts pending. Probes run concurrently across providers.
- A monotonic per-target generation guards stale results: each run claims the
  next token for its key, and a result applies only if no newer run started.
  `clearDetections` (on unpin) bumps the generation too, so an in-flight run
  cannot repopulate a cleared entry and an unpin followed by a repin re-probes
  from scratch.

## Consequences

- Tests inject `probeTimeoutMs` and fake `ssh_exec` latency.
- New remote operations should follow the pending, failed, ready model and the
  generation guard.
