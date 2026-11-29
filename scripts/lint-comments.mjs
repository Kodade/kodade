import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { extname } from "node:path";
import { pathToFileURL } from "node:url";


const BASELINE = "scripts/comment-baseline.json";
const SCANNED = /\.(rs|ts|tsx|js|mjs|cjs|css|html|ya?ml|toml)$/;
const SKIPPED = /^(docs|node_modules|dist|src-tauri\/(target|gen))\//;
const ALLOWED_DIRECTIVES = [
  /^#\s*v\d[\w.]*$/,
  /^\/\/\s*@ts-(expect-error|ignore|nocheck)\b/,
  /^\/\/\/\s*<reference\b/,
  /^\/\/\s*@vitest-environment\s+[\w-]+$/,
];

function slashLexer(text, { nested, chars, raw }) {
  const out = [];
  let i = 0;
  let line = 1;
  const n = text.length;
  const advance = (to) => {
    for (; i < to; i++) if (text[i] === "\n") line++;
  };
  while (i < n) {
    const c = text[i];
    const next = text[i + 1];
    if (c === "/" && next === "/") {
      const end = text.indexOf("\n", i) === -1 ? n : text.indexOf("\n", i);
      out.push({ line, text: text.slice(i, end) });
      i = end;
    } else if (c === "/" && next === "*") {
      const start = i;
      const startLine = line;
      let depth = 0;
      while (i < n) {
        if (text[i] === "/" && text[i + 1] === "*") {
          depth++;
          i += 2;
        } else if (text[i] === "*" && text[i + 1] === "/") {
          depth = nested ? depth - 1 : 0;
          i += 2;
          if (depth === 0) break;
        } else {
          if (text[i] === "\n") line++;
          i++;
        }
      }
      out.push({ line: startLine, text: text.slice(start, i) });
    } else if (raw && c === "r" && /^r#*"/.test(text.slice(i, i + 20)) && !/\w/.test(text[i - 1] ?? "")) {
      const hashes = text.slice(i + 1).match(/^#*/)[0];
      const close = text.indexOf(`"${hashes}`, i + 2 + hashes.length);
      advance(close === -1 ? n : close + 1 + hashes.length);
    } else if (c === '"' || (!chars && c === "'")) {
      let j = i + 1;
      while (j < n && text[j] !== c) j += text[j] === "\\" ? 2 : 1;
      advance(j + 1);
    } else if (chars && c === "'") {
      const m = text.slice(i).match(/^'(\\(x[0-9a-fA-F]{2}|u\{[0-9a-fA-F]+\}|.)|[^\\'])'/u);
      advance(i + (m ? m[0].length : 1));
    } else {
      advance(i + 1);
    }
  }
  return out;
}

const REGEX_AFTER_WORD = /^(return|typeof|instanceof|in|of|new|delete|void|throw|case|do|else|yield|await)$/;

function jsComments(text) {
  const out = [];
  const n = text.length;
  const braces = [];
  let i = 0;
  let line = 1;
  let prev = "";
  const advance = (to) => {
    for (; i < to; i++) if (text[i] === "\n") line++;
  };
  const regexAllowed = () => prev === "" || /[(,=:[!&|?{};+\-*%<>~^]$/.test(prev) || REGEX_AFTER_WORD.test(prev);
  const template = () => {
    i++;
    while (i < n) {
      if (text[i] === "\\") advance(i + 2);
      else if (text[i] === "`") {
        i++;
        return;
      } else if (text[i] === "$" && text[i + 1] === "{") {
        i += 2;
        braces.push("template");
        prev = "{";
        return;
      } else advance(i + 1);
    }
  };
  while (i < n) {
    const c = text[i];
    const next = text[i + 1];
    if (c === "/" && next === "/") {
      const nl = text.indexOf("\n", i);
      const end = nl === -1 ? n : nl;
      out.push({ line, text: text.slice(i, end) });
      i = end;
    } else if (c === "/" && next === "*") {
      const close = text.indexOf("*/", i + 2);
      const end = close === -1 ? n : close + 2;
      const startLine = line;
      const body = text.slice(i, end);
      advance(end);
      out.push({ line: startLine, text: body });
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && text[j] !== c && text[j] !== "\n") j += text[j] === "\\" ? 2 : 1;
      advance(j + 1);
      prev = "str";
    } else if (c === "`") {
      template();
      prev = "str";
    } else if (c === "/" && regexAllowed()) {
      let j = i + 1;
      let cls = false;
      while (j < n && text[j] !== "\n") {
        if (text[j] === "\\") j++;
        else if (text[j] === "[") cls = true;
        else if (text[j] === "]") cls = false;
        else if (text[j] === "/" && !cls) break;
        j++;
      }
      advance(j + 1);
      prev = "str";
    } else if (c === "{") {
      braces.push("block");
      prev = "{";
      i++;
    } else if (c === "}") {
      if (braces.pop() === "template") {
        i--;
        template();
        prev = "str";
      } else {
        prev = "}";
        i++;
      }
    } else if (/\s/.test(c)) {
      advance(i + 1);
    } else if (/[\w$]/.test(c)) {
      const m = text.slice(i).match(/^[\w$]+/)[0];
      prev = m;
      i += m.length;
    } else {
      prev = c;
      i++;
    }
  }
  return out;
}

function hashComments(text) {
  const out = [];
  text.split("\n").forEach((src, idx) => {
    let quote = null;
    for (let i = 0; i < src.length; i++) {
      const c = src[i];
      if (quote) {
        if (c === "\\" && quote === '"') i++;
        else if (c === quote) quote = null;
      } else if (c === '"' || c === "'") {
        quote = c;
      } else if (c === "#" && (i === 0 || /\s/.test(src[i - 1]))) {
        out.push({ line: idx + 1, text: src.slice(i).trimEnd() });
        break;
      }
    }
  });
  return out;
}

function htmlComments(text) {
  const out = [];
  for (const m of text.matchAll(/<!--[\s\S]*?-->/g)) {
    out.push({ line: text.slice(0, m.index).split("\n").length, text: m[0] });
  }
  for (const block of text.matchAll(/<(script|style)\b[^>]*>([\s\S]*?)<\/\1>/g)) {
    const offset = text.slice(0, block.index + block[0].indexOf(block[2])).split("\n").length - 1;
    for (const c of slashLexer(block[2], { nested: false, chars: false, raw: false })) {
      out.push({ line: c.line + offset, text: c.text });
    }
  }
  return out;
}

export function commentsIn(file, text) {
  const ext = extname(file);
  let found;
  if (ext === ".rs") found = slashLexer(text, { nested: true, chars: true, raw: true });
  else if (/\.(ts|tsx|js|mjs|cjs)$/.test(ext)) found = jsComments(text);
  else if (ext === ".css") found = slashLexer(text, { nested: false, chars: false, raw: false });
  else if (ext === ".html") found = htmlComments(text);
  else found = hashComments(text);
  return found.filter((c) => !(c.line === 1 && c.text.startsWith("#!")) && !ALLOWED_DIRECTIVES.some((re) => re.test(c.text.trim())));
}

function trackedFiles() {
  return execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { encoding: "utf8" })
    .split("\n")
    .filter((f) => SCANNED.test(f) && !SKIPPED.test(f) && existsSync(f));
}

function counts(files) {
  const result = {};
  for (const file of files) {
    const n = commentsIn(file, readFileSync(file, "utf8")).length;
    if (n > 0) result[file] = n;
  }
  return result;
}

function main() {
  const args = process.argv.slice(2);
  if (args[0] === "--list") {
    const files = args.length > 1 ? args.slice(1) : trackedFiles();
    for (const file of files) {
      for (const c of commentsIn(file, readFileSync(file, "utf8"))) {
        console.log(`${file}:${c.line}: ${c.text.replace(/\n/g, "\n    ")}`);
      }
    }
    return;
  }

  const baseline = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, "utf8")) : {};
  const current = counts(trackedFiles());

  if (args[0] === "--update") {
    const next = {};
    for (const [file, n] of Object.entries(current)) {
      const capped = Math.min(n, baseline[file] ?? (existsSync(BASELINE) ? 0 : n));
      if (capped > 0) next[file] = capped;
    }
    const sorted = Object.fromEntries(Object.entries(next).sort(([a], [b]) => a.localeCompare(b)));
    writeFileSync(BASELINE, `${JSON.stringify(sorted, null, 2)}\n`);
    const total = Object.values(sorted).reduce((a, b) => a + b, 0);
    console.log(`comment baseline: ${Object.keys(sorted).length} files, ${total} comments`);
    return;
  }

  const over = [];
  const stale = [];
  for (const [file, n] of Object.entries(current)) {
    if (n > (baseline[file] ?? 0)) over.push(`${file}: ${n} comments, baseline allows ${baseline[file] ?? 0}`);
  }
  for (const [file, n] of Object.entries(baseline)) {
    if ((current[file] ?? 0) < n) stale.push(`${file}: ${current[file] ?? 0} comments, baseline still says ${n}`);
  }
  if (over.length) {
    console.error("New code comments are banned. Put the reason in a name, a test, or an ADR in docs/adr/.");
    console.error(over.join("\n"));
    console.error("Run `node scripts/lint-comments.mjs --list <file>` to see them.");
  }
  if (stale.length) {
    console.error("Comments were removed; lock in the lower count with `node scripts/lint-comments.mjs --update`.");
    console.error(stale.join("\n"));
  }
  if (over.length || stale.length) process.exit(1);
  const total = Object.values(current).reduce((a, b) => a + b, 0);
  console.log(`comment ratchet ok: ${total} comments left in ${Object.keys(current).length} files`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
