# ADR 0014: Embedded browser isolation and viewer document serving

Status: accepted
Date: 2026-11-29

## Context

`browser.rs` hosts remote pages in a Wry child webview. `document.rs` serves
project files to the viewer through a custom URI handler.

## Decision

- Tauri's command bridge is never registered on a browser child. The IPC guard
  script (`IPC_GUARD_SCRIPT`) makes that absence explicit to remote documents
  before their scripts run, and navigation loads only after platform isolation
  setup so no remote page sees Tauri internals in its earliest script.
- Wry's own `window.ipc` script is non-configurable once it runs, so macOS
  creation removes it before loading any URL and installs the immutable guard.
  WebView2 does not expose Wry's script registration id, so the shim remains
  on Windows; there, messaging is disabled before the first remote load so the
  shim cannot cross the page and native boundary. Wry registers an inert
  `WebMessageReceived` callback even with no IPC closure, so the WebView2
  facility itself is disabled.
- History uses native APIs (`WKWebView` on macOS, WebView2 on Windows) because
  Wry has no cross-platform history. Browser commands never evaluate code
  inside the remote page.
- The webview registry is thread-local: Wry webviews are main-thread objects,
  and this makes the invariant structural and avoids unsafe `Send` wrappers.
- `document::serve` serves only documents whose decoded path stays inside the
  active root. It opens the file, then reads the kernel's descriptor path
  (`opened_file_path`, `F_GETPATH` on macOS) instead of the original
  replaceable pathname, so a symlink swap after validation is caught
  (`verify_opened_file_is_confined`). On Windows the comparison uses
  `FILE_NAME_OPENED`: SMB cannot answer normalized-name queries without
  traverse access to every ancestor, so the handle keeps the spelling used to
  open each component, and a lossless ordinal comparison handles case without
  weakening the final-object proof. 8.3 alias spellings can conservatively
  deny.
- Range support is the single shape PDFKit uses for seeking; suffix and
  multi-range requests are rejected, never approximated
  (`parse_single_range`).
- The two `unsafe` blocks in `opened_file_path` (macOS) are sound because
  `file` owns a valid descriptor for the call, the buffer is a writable
  `MAXPATHLEN` allocation as `F_GETPATH` requires, and `F_GETPATH` writes a
  NUL-terminated path on success.

## Consequences

- A new browser command must not evaluate script in the remote page.
- A new document type extends the served allowlist in `document_spec`, with a
  size cap.
