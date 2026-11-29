# ADR 0142: MLX sidecar supervisor and advisory context

Status: accepted
Date: 2026-11-29

## Context

`mlx_lm.server` has no API-key option and no context-size control. Ködade
ships an embedded Python supervisor (`SIDECAR_SUPERVISOR` in `mlx.rs`) that
adds a constant-time bearer check, adopts the listener modeld reserved, and
exits on stdin EOF. The context length a user picks for an MLX model is
recorded but not enforced (issue 141).

## Decision

- Keep the supervisor. Removing it would expose an unauthenticated sidecar
  port and orphan it on parent death; both gaps are upstream.
- Drop it when `mlx_lm.server` ships both an auth option and a way to inherit
  a listener or exit with its parent; check on each `mlx-lm` pin bump.
- Context stays advisory for MLX: the engine reports
  `context_length_is_advisory`, and the UI says so. The KödLocal panel shows
  a note under the context field on macOS and labels a loaded model's
  context "advisory, not enforced" (`loadedContextLabel`).
- If upstream adds a context limit, pass it through and stop marking the
  value advisory.

## Consequences

- Users see that an MLX model can use more memory than the estimate.
- The supervisor remains Ködade-owned code with its own tests in `mlx.rs`.
