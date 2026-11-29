# ADR 0025: KödLocal inference daemon (modeld)

Status: accepted
Date: 2026-11-29

## Context

`src-tauri/src/modeld/` is KödLocal's shared daemon: an OpenAI-compatible
loopback transport over an engine registry that picks a native engine by model
format (GGUF through llama, MLX through a Python sidecar). The comments there
recorded why the seams sit where they do.

## Decision

Seams and selection (`engine.rs`, `mod.rs`):

- Engines own native state and token generation. Transport and TypeScript
  callers stay independent of the model format, and format selection lives in
  the registry, never in HTTP handlers.
- A complete MLX snapshot is a directory, even if named `*.gguf`; only actual
  GGUF files use the extension path. An MLX directory needs both required
  artifacts, checked in one place so the registry, desktop custom-path
  validation, and the engine agree. A directory that merely contains a JSON
  file is never runnable weights.
- Admission estimates on-disk size before an engine allocates native memory.
  File bytes are the portable baseline and engines can override it. Hugging
  Face snapshots use file symlinks into a blob cache, so linked files count but
  linked directories are not followed. The portable preflight is conservative,
  and the daemon still unloads a model that exceeds its own budget after
  loading.
- An engine-side process crash is terminal for the resident model: the handle
  is dropped so `/v1/models` never reports a dead model usable. An unsupported
  request (for example MLX plus a grammar) leaves a healthy model loaded. If the
  engine already started generating when a failure happens, it is unloaded
  before the registry is cleared so no resident child is orphaned.
- Shutdown is explicit: unload runs after the router stops accepting work and
  begins as soon as shutdown is requested on a detached blocking task, running
  alongside axum's graceful drain. The idempotent call after `serve` returns is
  the join-side safety net, and engine `Drop` is the last safety net for error
  paths. Managed MLX sidecars are reaped on every path.

HTTP surface (`http.rs`):

- The desktop webview talks directly to the loopback surface so chat never
  crosses IPC. That convenience stays narrow: no wildcard CORS and no LAN bind
  escape hatch; the CLI refuses every non-loopback bind. Every route but
  health requires the per-launch bearer token (ADR 0140).
- CORS governs browser response access, not whether a cross-origin request
  reaches loopback, so disallowed POST origins are rejected at the request
  boundary before any mutating handler. Non-browser callers may omit `Origin`.
  A bodyless or form "simple" POST has neither JSON nor the daemon header and
  is rejected. The daemon header makes every browser shutdown attempt preflight
  and is also checked server-side, so a local process with no `Origin` still
  cannot trigger lifecycle teardown with a bodyless POST.

llama (`llama.rs`): `llama_sampler_sample` already applies and accepts the
selected token, so accepting it again would advance a grammar twice and
corrupt its stack. Chat-template fallbacks come from the shipped fix registry
(ADR 0141).

MLX sidecar (`mlx.rs`): MLX Python bindings stay outside the Rust process. The
engine owns a loopback-only `mlx_lm server` child and proxies it through the
existing transport, so callers never learn the sidecar port. The embedded
supervisor adds bearer auth and parent-death handling that upstream lacks
(ADR 0142). modeld reserves the listener before spawn, the child inherits the bound
descriptor, and modeld keeps its copy open for that generation (it never
accepts on it) so a port takeover is impossible even if the child exits between
identity verification and connection. The fixed host literal lives in one
constructor so no model path or future caller can widen exposure. Closing the
liveness pipe is the crash-containment path; explicit teardown also signals the
retained process-group id even if the leader already exited, so helpers cannot
survive as orphans. If thread creation fails after generation state was
captured, that exact sidecar is killed before the registry observes the
terminal internal error and clears its matching generation; a state reachable
only after an in-flight proxy saw a sidecar failure is internal so the registry
clears its stale handle. mlx_lm reports the canonical model directory as its
model id while the daemon's public id is the directory basename, so the
translation stays in this proxy. mlx_lm emits exact completion usage in its
final SSE event when asked, which lets the daemon report measured tokens per
second. SSE comments and non-`data` fields are keepalives, and returning to
the select loop keeps cancellation active when upstream sends only progress.
`socket_fdinfo` is private Darwin ABI: the SDK-stable structure is 792 bytes
on supported 64-bit macOS, so the code uses an aligned opaque buffer and reads
only the documented TCP fields from `sys/proc_info.h`.

## Consequences

- The MLX tests include a helper that exits before its descendant so the parent
  test can prove retained process-group teardown after the leader is gone.
- Do not add listeners or model-format branches to `http.rs`; its only auth is
  the launch-token middleware from ADR 0140.
