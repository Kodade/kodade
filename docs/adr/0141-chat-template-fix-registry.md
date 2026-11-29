# ADR 0141: Chat-template fix registry

Status: accepted
Date: 2026-11-29

## Context

When a GGUF's embedded chat template failed, the llama engine fell back to a
hard-coded `match` on architecture. Adding a fix for a new broken template
meant a code change (issue 140).

## Decision

- The fixes are data: `src-tauri/src/modeld/chat_template_fixes.json`,
  embedded at build time and parsed once by `chat_templates::TemplateFixes`.
- The registry has a `version` (only `1` is accepted), a `default` template,
  `by_template_sha256` (SHA-256 of the embedded `tokenizer.chat_template`
  mapped to a replacement), and ordered `by_architecture` substring rules.
- Prompt formatting order: a hash match replaces a known-broken embedded
  template even when it would apply; otherwise the embedded template is
  tried; on failure the architecture rule, then the default, is used.
  `fallback_template` keeps its signature and reads the registry.
- Values are llama.cpp built-in template names or full template strings.

## Consequences

- A new fix is a JSON entry and a test, with no engine or caller change.
- A downloaded registry would load through `TemplateFixes::from_json`; it is
  not built because no fix entries exist yet that need to ship out of band.
