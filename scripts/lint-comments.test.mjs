import assert from "node:assert/strict";
import test from "node:test";
import { commentsIn } from "./lint-comments.mjs";

const texts = (file, src) => commentsIn(file, src).map((c) => c.text);

test("finds line and block comments in TypeScript", () => {
  assert.deepEqual(texts("a.ts", "const a = 1; // one\n/* two */\nconst b = 2;\n"), ["// one", "/* two */"]);
});

test("ignores comment markers inside strings, templates, and regexes", () => {
  const src = [
    'const url = "https://kodade.com";',
    "const t = `a // b ${x ? '/*' : `//`} c`;",
    "const re = /\\/\\/[^/]*/g;",
    "const d = a / b / c;",
    "const j = <a href=\"//x\">{/* jsx */}</a>;",
  ].join("\n");
  assert.deepEqual(texts("a.tsx", src), ["/* jsx */"]);
});

test("handles Rust raw strings, lifetimes, and nested block comments", () => {
  const src = 'fn f<\'a>(s: &\'a str) { let r = r#"// no"#; let c = \'/\'; } /* a /* b */ c */ // yes\n';
  assert.deepEqual(texts("a.rs", src), ["/* a /* b */ c */", "// yes"]);
});

test("allows tool directives and shebangs", () => {
  assert.deepEqual(texts("a.ts", "// @ts-expect-error\nlet x = 1;\n"), []);
  assert.deepEqual(texts("a.test.tsx", "// @vitest-environment happy-dom\nlet x = 1;\n"), []);
  assert.deepEqual(texts("a.yml", "uses: actions/checkout@abc # v6\n# real\n"), ["# real"]);
  assert.deepEqual(texts("a.mjs", "#!/usr/bin/env node\nlet x = 1;\n"), []);
});
