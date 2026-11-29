# ADR 0015: Cargo features and dependency choices

Status: accepted
Date: 2026-11-29

## Context

`src-tauri/Cargo.toml` and `src-tauri/.cargo/config.toml` hold build choices
that cannot be read from the code. Several dependencies exist to avoid
hand-rolled security or platform code.

## Decision

- The Tauri bundler needs the app binary named explicitly because the crate
  also ships standalone helpers (`kodade-mcp`, `kodade-modeld`, the tool host).
- Voice (`whisper-rs`) and KödLocal (llama.cpp) each vendor ggml through
  separate upstream crates, and MSVC cannot link both copies into one binary.
  Each native subsystem sits behind its own feature, and the matrices build and
  test independently. Native GGUF inference is opt-in, so ordinary Ködade
  builds never compile llama.cpp. Windows release builds opt into Vulkan
  explicitly; keeping it out of `modeld` keeps that feature a CPU-only variant
  with no Vulkan loader. `modeld-vulkan` adds the backend for the GPU
  artifact; CUDA is intentionally absent. The llama.cpp bindings and their
  `-sys` crate are pinned together; the pin includes the fix for
  CVE-2026-2069 (cycle detection and the iterative GBNF fix).
- Public builds omit the development feature set. The Tauri config enables it
  for development so unfinished product surfaces fail closed at native IPC.
  KödWork is available in public builds independently and is also enabled
  through `development-features`.
- Distribution builds must not inherit CPU instructions from the build host,
  so `.cargo/config.toml` sets `GGML_NATIVE = "OFF"`. Metal is enabled
  separately by the macOS whisper-rs feature.
- `kodade-mcp` is a standalone stdio server so agents can use the KödMem
  database while the desktop app is closed. It uses the official MCP Rust SDK
  pinned at the protocol gate, with a minimal feature set (server model and
  stdio transport). Secret rejection uses exact, auditable matching; NFKC
  normalization closes Unicode-width and compatibility bypasses while the
  original text stays untouched for accepted writes.
- KödMem uses bundled SQLite so WAL and FTS5 behave identically on supported
  macOS and Windows. Recovery serializes across independently opened app and
  MCP processes with `fs2` file locks, not in-process clones. Recovery
  validation rebuilds the bounded pre-migration project tree in an
  auto-cleaned temp directory with `tempfile`, which the tests already use.
- `trash` provides recoverable delete across macOS, XDG, and the Recycle Bin.
  `sha2` backs the config-write optimistic concurrency check; it is already
  vendored transitively and is cheaper and safer than a hand-rolled SHA-256.
  `getrandom` supplies OS entropy for local capability tokens. `encoding_rs`
  decodes llama.cpp token pieces incrementally as UTF-8 and is optional,
  native-engine only.
- The updater (#98) checks GitHub Releases' `latest.json`, downloads, and
  relaunches. The check, prompt, and progress flow is product logic and runs
  from TypeScript.
- KödLocal's model daemon and the internal browser bridge share one async HTTP
  stack (`axum`, `tokio`, `tower-http`), kept out of product logic and bound to
  loopback.
- The browser child is built directly through Tauri's Wry runtime, because
  Tauri-managed `WebviewBuilder` instances receive the app IPC bridge. Both
  desktop targets use the same pinned Wry API; the Apple bindings remove Wry's
  inert shim before navigation and install Kodade's guard. On Windows the COM
  bindings gate frames and drive native history, since Wry's cross-platform
  navigation handler covers only the main document.
- Windows-only test dependencies (a Win32 parent window and message loop, and
  inspection of the Wry child HWND) reuse the Tao and Windows crate releases
  Tauri and Wry already resolve, so production gains no second windowing
  stack.

## Consequences

- The matching comments stay in `src-tauri/Cargo.toml` for now. The file is an
  input to the dependency license bundle (`pnpm licenses:verify`), which only
  regenerates on macOS with `cargo-about`. A follow-up deletes them when the
  bundle is regenerated.

- A new native engine gets its own feature; do not link two ggml copies.
- Adding a dependency here states why in the PR, and standard crates beat
  hand-rolled security code.
