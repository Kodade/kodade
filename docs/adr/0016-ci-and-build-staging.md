# ADR 0016: CI workflows and build staging

Status: accepted
Date: 2026-11-29

## Context

`.github/workflows/quality.yml`, `windows.yml`, `dependabot.yml`, and the
`scripts/stage-*.mjs` and `scripts/vendor-kodskills.mjs` scripts carry choices
that are invisible in the YAML or script body.

## Decision

- Dependabot routine version-update batches stay paused through the first
  release. Repository security updates stay enabled independently in GitHub
  settings.
- Cargo-only tests in `quality.yml` need Tauri metadata, not a staged frontend
  or bundle payload, so they point at the checked-in root page and disable
  resources for that compile. The frontend job verifies the real public build
  config. Recovery tests spawn concurrent processes, so the harness serializes
  them to keep unrelated database tests from interfering.
- Windows is a development and QA platform, not a supported public release.
  The expensive packaging proof in `windows.yml` is manual until physical QA
  and signing gates close. The job timeout is 90 minutes (was 60) because the
  voice and KödLocal matrices compile separate ggml engines, then the NSIS
  release build compiles whisper.cpp again outside the short test target
  directory; a cold runner needs just over an hour.
- Tauri's build script validates every configured resource even during
  `cargo check` and `clippy`, so the bundled CLI must exist before the Rust
  gates run.
- The ConPTY test step (issue #91) caps `PATH` bloat: cargo prepends every
  native link-search directory to `PATH` for test binaries on Windows, and
  `whisper-rs-sys` emits one per cmake build-tree directory. A short
  `CARGO_TARGET_DIR` shrinks each entry and Ninja flattens the tree, keeping
  `PATH` under `cmd.exe`'s per-variable limit of about 8 KiB. The override is
  scoped to that step only, because the later NSIS and checksum steps read the
  default `src-tauri/target` paths. The trade-off is that the step rebuilds
  native deps instead of sharing the rust-cache target directory. The next
  test step shares the same `C:\ct` build tree: with the default target
  directory it recompiles the whisper.cpp and ggml deps from scratch (the
  cache snapshot predates them) and times out at 5 minutes before its one test
  runs. The `exec.rs` regression tests prove the cap holds; the shipped app
  never carries those directories and runs `gh` by absolute path.
- Staging builds KödLocal's native helpers before Tauri bundles resources
  (`scripts/stage-modeld.mjs`) and signs them there; the public flavor stages
  only approved helpers, data, and notices (`scripts/stage-public-resources.mjs`).
  See ADR 0011.
- `scripts/vendor-kodskills.mjs` is the only networked step and is run by
  maintainers before release.

## Consequences

- Changing a timeout, a target directory, or a step's `CARGO_TARGET_DIR` needs
  the reasons above checked first.
