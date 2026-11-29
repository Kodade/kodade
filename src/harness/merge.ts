import { applyEdits, modify, parse as parseJsonc, type ParseError } from "jsonc-parser";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import type { DiffHunk } from "./contract";

export type McpFormat = "json" | "jsonc" | "toml";
export type McpKeyPath = string | readonly string[];

export type McpServerSpec = {
  name: string;
  config: Record<string, unknown>;
};

export type McpMerge = {
  before: string;
  after: string;
  touchedKey: string;
  diff: DiffHunk[];
  isNewFile: boolean;
  operation: "add" | "update" | "remove";
};

export function mergeMcpServer(
  before: string,
  format: McpFormat,
  keyPath: McpKeyPath,
  spec: McpServerSpec,
): McpMerge {
  const name = spec.name.trim();
  if (!name) {
    throw new Error("a server name is required");
  }
  const touchedKey = `${displayKeyPath(keyPath)}.${name}`;
  const isNewFile = before.trim().length === 0;
  let operation: McpMerge["operation"] = "add";

  if (!isNewFile) {
    const rootBefore = parseByFormat(before, format);
    assertKeyPathIsObjectOrAbsent(rootBefore, keyPath, format);
    const existing = serverMapOf(rootBefore, keyPath);
    if (Object.prototype.hasOwnProperty.call(existing, name)) {
      if (!isKodadeOwnedServer(name, existing[name], spec.config)) {
        throw new Error(`an MCP server named "${name}" already exists in this config`);
      }
      operation = "update";
    }
  }

  const after = operation === "update"
    ? format === "toml"
      ? updateTomlServer(before, keyPath, name, spec.config)
      : mergeJsonc(before, keyPath, name, spec.config, false)
    : format === "toml"
      ? mergeTomlAppend(before, keyPath, name, spec.config, isNewFile)
      : mergeJsonc(before, keyPath, name, spec.config, isNewFile);

  if (operation === "update") {
    assertSingleServerUpdated(before, after, format, keyPath, name, spec.config);
  } else {
    assertSingleServerAdded(before, after, format, keyPath, name);
  }

  return { before, after, touchedKey, diff: lineDiff(before, after), isNewFile, operation };
}

export function removeMcpServer(
  before: string,
  format: McpFormat,
  keyPath: McpKeyPath,
  spec: McpServerSpec,
): McpMerge {
  const name = spec.name.trim();
  if (!name) throw new Error("a server name is required");
  if (!before.trim()) throw new Error(`the managed MCP server "${name}" is not configured`);
  const parsed = parseByFormat(before, format);
  const existing = serverMapOf(parsed, keyPath)[name];
  if (!deepEqual(existing, spec.config) || !isKodadeOwnedServer(name, existing, spec.config)) {
    throw new Error(`refusing to remove MCP server "${name}": it is not the expected Ködade entry`);
  }
  const after = format === "toml"
    ? removeTomlServer(before, keyPath, name)
    : applyEdits(before, modify(before, [...keySegments(keyPath), name], undefined, {}));
  assertSingleServerRemoved(before, after, format, keyPath, name);
  return {
    before,
    after,
    touchedKey: `${displayKeyPath(keyPath)}.${name}`,
    diff: lineDiff(before, after),
    isNewFile: false,
    operation: "remove",
  };
}

function mergeJsonc(
  before: string,
  keyPath: McpKeyPath,
  name: string,
  config: Record<string, unknown>,
  isNewFile: boolean,
): string {
  if (isNewFile) {
    const doc = nestByPath(keyPath, name, config);
    return `${JSON.stringify(doc, null, 2)}\n`;
  }
  const edits = modify(before, [...keySegments(keyPath), name], config, {});
  return applyEdits(before, edits);
}

function mergeTomlAppend(
  before: string,
  keyPath: McpKeyPath,
  name: string,
  config: Record<string, unknown>,
  isNewFile: boolean,
): string {
  let block = stringifyToml(nestByPath(keyPath, name, config)).trimEnd();
  if (isNewFile) {
    return `${block}\n`;
  }
  const eol = before.includes("\r\n") ? "\r\n" : "\n";
  if (eol === "\r\n") block = block.replace(/\n/g, eol);
  const base = before.replace(/\s*$/, "");
  return `${base}${eol}${eol}${block}${eol}`;
}

function updateTomlServer(
  before: string,
  keyPath: McpKeyPath,
  name: string,
  config: Record<string, unknown>,
): string {
  const dotted = tomlKeyPath(keyPath);
  const header = `[${dotted}.${name}]`;
  const descendantPrefix = `[${dotted}.${name}.`;
  const lines = before.match(/.*(?:\r\n|\n|$)/g) ?? [];
  const starts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length;
  }
  const headerIndex = lines.findIndex((line) => line.replace(/\r?\n$/, "").trim() === header);
  if (headerIndex < 0) {
    throw new Error(
      `refusing to update "${displayKeyPath(keyPath)}.${name}": the existing Ködade server is not a standalone TOML table`,
    );
  }
  const nextTable = lines.findIndex((line, index) => {
    if (index <= headerIndex) return false;
    const trimmed = line.replace(/\r?\n$/, "").trim();
    return trimmed.startsWith("[") && !trimmed.startsWith(descendantPrefix);
  });
  const end = starts[preservedTomlSuffixStart(lines, headerIndex, nextTable)] ?? before.length;
  const eol = before.includes("\r\n") ? "\r\n" : "\n";
  const block = stringifyToml(nestByPath(keyPath, name, config)).trimEnd().replace(/\n/g, eol);
  return `${before.slice(0, starts[headerIndex])}${block}${eol}${before.slice(end)}`;
}

function removeTomlServer(before: string, keyPath: McpKeyPath, name: string): string {
  const dotted = tomlKeyPath(keyPath);
  const header = `[${dotted}.${name}]`;
  const descendantPrefix = `[${dotted}.${name}.`;
  const lines = before.match(/.*(?:\r\n|\n|$)/g) ?? [];
  const starts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length;
  }
  const headerIndex = lines.findIndex((line) => line.replace(/\r?\n$/, "").trim() === header);
  if (headerIndex < 0) throw new Error(`managed MCP server "${name}" is not a standalone TOML table`);
  const nextTable = lines.findIndex((line, index) => {
    if (index <= headerIndex) return false;
    const trimmed = line.replace(/\r?\n$/, "").trim();
    return trimmed.startsWith("[") && !trimmed.startsWith(descendantPrefix);
  });
  const start = starts[headerIndex];
  const end = starts[preservedTomlSuffixStart(lines, headerIndex, nextTable)] ?? before.length;
  const left = before.slice(0, start).replace(/[ \t]*(?:\r?\n)?$/, "");
  const right = before.slice(end).replace(/^(?:\r?\n)?/, "");
  if (!left) return right;
  if (!right) return `${left}${before.includes("\r\n") ? "\r\n" : "\n"}`;
  const eol = before.includes("\r\n") ? "\r\n" : "\n";
  return `${left}${eol}${eol}${right}`;
}

function preservedTomlSuffixStart(
  lines: readonly string[],
  headerIndex: number,
  nextTable: number,
): number {
  let index = nextTable < 0 ? lines.length : nextTable;
  while (index > headerIndex + 1) {
    const trimmed = lines[index - 1].replace(/\r?\n$/, "").trim();
    if (trimmed !== "" && !trimmed.startsWith("#")) break;
    index--;
  }
  return index;
}

function assertSingleServerAdded(
  before: string,
  after: string,
  format: McpFormat,
  keyPath: McpKeyPath,
  name: string,
): void {
  const rootBefore = before.trim().length === 0 ? {} : parseByFormat(before, format);
  let rootAfter: unknown;
  try {
    rootAfter = parseByFormat(after, format);
  } catch (error) {
    if (format === "toml") {
      throw new Error(
        `refusing to write: "${displayKeyPath(keyPath)}" is likely defined as an inline TOML table in this file, which cannot be extended with a "[${displayKeyPath(keyPath)}.${name}]" header — edit the file directly to convert it to table headers first (${errText(error)})`,
      );
    }
    throw error;
  }

  const mapBefore = serverMapOf(rootBefore, keyPath);
  const mapAfter = serverMapOf(rootAfter, keyPath);
  const beforeKeys = Object.keys(mapBefore);
  const afterKeys = Object.keys(mapAfter);

  const added = afterKeys.filter((key) => !beforeKeys.includes(key));
  const removed = beforeKeys.filter((key) => !afterKeys.includes(key));
  if (removed.length > 0) {
    throw new Error(`refusing to write: merge would drop existing server(s): ${removed.join(", ")}`);
  }
  if (added.length !== 1 || added[0] !== name) {
    throw new Error(
      `refusing to write: merge touched more than the intended key (added: ${added.join(", ") || "none"})`,
    );
  }
  for (const key of beforeKeys) {
    if (!deepEqual(mapBefore[key], mapAfter[key])) {
      throw new Error(`refusing to write: merge altered the existing server "${key}"`);
    }
  }
  if (!deepEqual(withoutKey(rootBefore, keyPath), withoutKey(rootAfter, keyPath))) {
    throw new Error(`refusing to write: merge changed config outside "${displayKeyPath(keyPath)}"`);
  }
}

function assertSingleServerUpdated(
  before: string,
  after: string,
  format: McpFormat,
  keyPath: McpKeyPath,
  name: string,
  config: Record<string, unknown>,
): void {
  const rootBefore = parseByFormat(before, format);
  const rootAfter = parseByFormat(after, format);
  const mapBefore = serverMapOf(rootBefore, keyPath);
  const mapAfter = serverMapOf(rootAfter, keyPath);
  const beforeKeys = Object.keys(mapBefore);
  const afterKeys = Object.keys(mapAfter);

  if (
    beforeKeys.length !== afterKeys.length ||
    beforeKeys.some((key) => !Object.prototype.hasOwnProperty.call(mapAfter, key))
  ) {
    throw new Error(`refusing to write: update changed the server key set under "${displayKeyPath(keyPath)}"`);
  }
  if (!deepEqual(mapAfter[name], config)) {
    throw new Error(`refusing to write: update did not produce the requested server config for "${name}"`);
  }
  for (const key of beforeKeys) {
    if (key !== name && !deepEqual(mapBefore[key], mapAfter[key])) {
      throw new Error(`refusing to write: update altered the existing server "${key}"`);
    }
  }
  if (!deepEqual(withoutKey(rootBefore, keyPath), withoutKey(rootAfter, keyPath))) {
    throw new Error(`refusing to write: update changed config outside "${displayKeyPath(keyPath)}"`);
  }
}

function assertSingleServerRemoved(
  before: string,
  after: string,
  format: McpFormat,
  keyPath: McpKeyPath,
  name: string,
): void {
  const rootBefore = parseByFormat(before, format);
  const rootAfter = after.trim() ? parseByFormat(after, format) : {};
  const mapBefore = serverMapOf(rootBefore, keyPath);
  const mapAfter = serverMapOf(rootAfter, keyPath);
  if (!Object.prototype.hasOwnProperty.call(mapBefore, name) || Object.prototype.hasOwnProperty.call(mapAfter, name)) {
    throw new Error(`refusing to write: removal did not remove only "${name}"`);
  }
  for (const key of Object.keys(mapBefore)) {
    if (key !== name && !deepEqual(mapBefore[key], mapAfter[key])) {
      throw new Error(`refusing to write: removal altered the existing server "${key}"`);
    }
  }
  if (!deepEqual(withoutKey(rootBefore, keyPath), withoutKey(rootAfter, keyPath))) {
    throw new Error(`refusing to write: removal changed config outside "${displayKeyPath(keyPath)}"`);
  }
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export function parseByFormat(text: string, format: McpFormat): unknown {
  const stripped = stripBom(text);
  if (format === "toml") {
    try {
      return parseToml(stripped);
    } catch (error) {
      throw new Error(`config is not valid TOML: ${errText(error)}`);
    }
  }
  const errors: ParseError[] = [];
  const value = parseJsonc(stripped, errors, { allowTrailingComma: true });
  if (errors.length > 0) {
    throw new Error(`config is not valid ${format.toUpperCase()} (${errors.length} parse error(s))`);
  }
  return value;
}

function assertKeyPathIsObjectOrAbsent(root: unknown, keyPath: McpKeyPath, format: McpFormat): void {
  let node: unknown = root;
  for (const segment of keySegments(keyPath)) {
    if (node === undefined || node === null) return;
    if (!isObject(node)) {
      throw new Error(
        `refusing to write: "${displayKeyPath(keyPath)}" is not an object in this ${format.toUpperCase()} config — cannot add a server under it`,
      );
    }
    node = node[segment];
  }
  if (node !== undefined && !isObject(node)) {
    throw new Error(
      `refusing to write: "${displayKeyPath(keyPath)}" is not an object in this ${format.toUpperCase()} config — cannot add a server under it`,
    );
  }
}

function serverMapOf(root: unknown, keyPath: McpKeyPath): Record<string, unknown> {
  let node: unknown = root;
  for (const segment of keySegments(keyPath)) {
    if (!isObject(node)) return {};
    node = node[segment];
  }
  return isObject(node) ? node : {};
}

function withoutKey(root: unknown, keyPath: McpKeyPath): unknown {
  if (!isObject(root)) return root;
  const segments = keySegments(keyPath);
  const remove = (node: Record<string, unknown>, index: number): Record<string, unknown> => {
    const copy = structuredClone(node);
    const segment = segments[index];
    if (index === segments.length - 1) {
      delete copy[segment];
      return copy;
    }
    const child = copy[segment];
    if (isObject(child)) {
      const cleaned = remove(child, index + 1);
      if (Object.keys(cleaned).length === 0) delete copy[segment];
      else copy[segment] = cleaned;
    }
    return copy;
  };
  return remove(root, 0);
}

function nestByPath(keyPath: McpKeyPath, name: string, value: unknown): Record<string, unknown> {
  const segments = [...keySegments(keyPath), name];
  const root: Record<string, unknown> = {};
  let node = root;
  for (let i = 0; i < segments.length - 1; i++) {
    const next: Record<string, unknown> = {};
    node[segments[i]] = next;
    node = next;
  }
  node[segments[segments.length - 1]] = value;
  return root;
}

function keySegments(keyPath: McpKeyPath): string[] {
  const segments = typeof keyPath === "string" ? keyPath.split(".") : [...keyPath];
  if (segments.length === 0 || segments.some((segment) => !segment)) {
    throw new Error("an MCP key path must contain non-empty segments");
  }
  return segments;
}

function displayKeyPath(keyPath: McpKeyPath): string {
  return keySegments(keyPath).map((segment) => /^[A-Za-z0-9_-]+$/.test(segment) ? segment : "<workspace>").join(".");
}

function tomlKeyPath(keyPath: McpKeyPath): string {
  const segments = keySegments(keyPath);
  if (segments.some((segment) => !/^[A-Za-z0-9_-]+$/.test(segment))) {
    throw new Error("nested machine-specific TOML MCP paths are not supported");
  }
  return segments.join(".");
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isKodadeOwnedServer(
  name: string,
  existing: unknown,
  proposed: Record<string, unknown>,
): boolean {
  const command = (value: unknown): string | null => {
    if (!isObject(value)) return null;
    if (typeof value.command === "string") return value.command;
    return Array.isArray(value.command) && typeof value.command[0] === "string"
      ? value.command[0]
      : null;
  };
  const existingCommand = command(existing);
  const proposedCommand = command(proposed);
  return (
    (name === "kodade-mem" ||
      name.startsWith("kodade-mem-") ||
      name === "kodade-browser" ||
      name === "kodade-local-delegate" ||
      name.startsWith("kodade-local-delegate-")) &&
    existingCommand !== null &&
    proposedCommand !== null &&
    (normalizeKodadeBundlePath(existingCommand) ===
      normalizeKodadeBundlePath(proposedCommand) ||
      (name === "kodade-browser" && isLegacyBrowserHelperMigration(existing, proposed)))
  );
}

const LEGACY_MACOS_BROWSER_HELPER_SUFFIXES = [
  "/Contents/Resources/helpers/kodade-mcp",
  "/Contents/Resources/kodade-local/bin/kodade-mcp",
] as const;
const STABLE_MACOS_BROWSER_HELPER_SUFFIX = "/Contents/MacOS/kodade-mcp";

function isLegacyBrowserHelperMigration(
  existing: unknown,
  proposed: Record<string, unknown>,
): boolean {
  const existingPath = browserHelperPath(existing);
  const proposedPath = browserHelperPath(proposed);
  if (!existingPath || !proposedPath) return false;
  const stableRoot = browserBundleRoot(proposedPath, STABLE_MACOS_BROWSER_HELPER_SUFFIX);
  if (!stableRoot) return false;
  return LEGACY_MACOS_BROWSER_HELPER_SUFFIXES.some(
    (suffix) => browserBundleRoot(existingPath, suffix) === stableRoot,
  );
}

function browserHelperPath(value: unknown): string | null {
  if (!isObject(value)) return null;
  if (
    typeof value.command === "string" &&
    deepEqual(Object.keys(value).sort(), ["args", "command"]) &&
    deepEqual(value.args, ["browser"])
  ) {
    return value.command;
  }
  if (
    Array.isArray(value.command) &&
    deepEqual(Object.keys(value).sort(), ["command", "enabled", "type"]) &&
    value.type === "local" &&
    value.enabled === true &&
    value.command.length === 2 &&
    typeof value.command[0] === "string" &&
    value.command[1] === "browser"
  ) {
    return value.command[0];
  }
  return null;
}

const KODADE_BUNDLE_SEGMENT = /\/kodade\.app(?=\/|$)/i;
const KODADE_BUNDLE_NAME = "/Kodade.app";

function normalizeKodadeBundlePath(path: string): string {
  return path.replace(KODADE_BUNDLE_SEGMENT, KODADE_BUNDLE_NAME);
}

function browserBundleRoot(path: string, suffix: string): string | null {
  if (!path.endsWith(suffix)) return null;
  const root = normalizeKodadeBundlePath(path.slice(0, -suffix.length));
  return root.endsWith(KODADE_BUNDLE_NAME) ? root : null;
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, i) => deepEqual(item, b[i]));
  }
  if (isObject(a) && isObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    return keysA.every(
      (key) => Object.prototype.hasOwnProperty.call(b, key) && deepEqual(a[key], b[key]),
    );
  }
  return false;
}

export function lineDiff(before: string, after: string): DiffHunk[] {
  const a = before.length === 0 ? [] : before.split("\n");
  const b = after.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const removed = a.slice(start, endA);
  const added = b.slice(start, endB);
  if (removed.length === 0 && added.length === 0) return [];
  return [
    {
      before: removed.join("\n"),
      after: added.join("\n"),
      context: start > 0 ? `after line ${start}` : "at start of file",
    },
  ];
}

function errText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
