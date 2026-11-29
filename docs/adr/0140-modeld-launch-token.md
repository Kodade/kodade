# ADR 0140: modeld launch token

Status: accepted
Date: 2026-11-29

## Context

`kodade-modeld` bound only to loopback and checked `Origin`, JSON, and its own
header on POSTs. Any local process could still list, load, unload, chat with,
or shut down the resident model (issue 136).

## Decision

- Every launch generates a fresh 256-bit token (`modeld::auth`). After the
  listener binds, the daemon writes it to
  `<data dir>/kodade-modeld-<port>.token`, where `<data dir>` is
  `KODADE_DATA_DIR` or Ködade's app data directory. The file is created
  `0600` without following symlinks, and the daemon removes it on exit only
  if it still holds its own token, so a newer launch on the same port keeps
  its file.
- Every route except `GET /kod/health` requires
  `Authorization: Bearer <token>`, compared in constant time. A missing,
  wrong, or malformed token gets `401` with error type
  `authentication_error`. The existing Origin and daemon-header checks stay
  as a second layer.
- `/kod/health` stays open: it returns only the identity marker, and the
  desktop's start and stop paths (ADR 0011) probe it before a token exists.
- Clients read the token, never pass it on a command line:
  - the desktop reads the file for shutdown and returns it in
    `local_modeld_status` so the webview's direct loopback calls send it;
  - `kodade-local` and the eval script wrap `fetch` with `modeldFetch`, which
    rereads the file on every request so a daemon relaunch needs no CLI
    restart. `KODADE_MODELD_TOKEN` overrides the file. A non-loopback base
    URL never receives the local token.
- CORS allows the `authorization` header for the approved webview origins.

## Consequences

- Same-user processes that can read the app data directory can still reach
  the daemon; the token stops other users, sandboxed apps without that
  access, and browser pages.
- Scripts that start their own daemon with a custom `KODADE_DATA_DIR` must
  give the daemon the same value as their client.
- HTTP tests cover rejection on every authenticated route, wrong and
  malformed tokens, the open health probe, and the preflight header.
