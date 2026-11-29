import { nativeBasename } from "../platform/native-path";
import type { ConfigDirEntry, ConfigScan, FileRead } from "../ipc/contract";
import type { ArtifactLocation, LocationScan } from "./contract";
import {
  artifactId,
  type ArtifactSource,
  type HarnessArtifact,
  type HarnessInventory,
  type HarnessScanError,
  type McpServerDetail,
} from "./model";

const DISABLED_SUFFIX = ".disabled";

const BACKUP_INFIX = ".kodade-bak-";

function isBackupName(name: string): boolean {
  return name.includes(BACKUP_INFIX);
}

const IGNORED_ENTRY_NAMES = new Set([".DS_Store", ".git", ".gitkeep"]);

const EMPTY: LocationScan = { artifacts: [], error: null };

function splitDisabled(name: string): { display: string; enabled: boolean } {
  if (name.endsWith(DISABLED_SUFFIX)) {
    return { display: name.slice(0, -DISABLED_SUFFIX.length), enabled: false };
  }
  return { display: name, enabled: true };
}

function stripExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

function sourceFor(entry: ConfigDirEntry): ArtifactSource {
  if (entry.isSymlink) return { via: "symlink", target: entry.target ?? "" };
  return entry.isDir ? { via: "dir" } : { via: "file" };
}

function scanError(loc: ArtifactLocation, message: string): HarnessScanError {
  return { cli: loc.cli, scope: loc.scope, kind: loc.kind, path: loc.path, message };
}

export function scanInstruction(loc: ArtifactLocation, read: FileRead): LocationScan {
  const name = nativeBasename(loc.path);
  const base: Omit<HarnessArtifact, "status" | "detail"> = {
    id: artifactId(loc.cli, loc.scope, "instruction", name),
    cli: loc.cli,
    scope: loc.scope,
    kind: "instruction",
    name,
    path: loc.path,
    source: { via: "file" },
    enabled: true,
  };

  if (read.kind === "text") {
    const lines = read.content ? read.content.replace(/\n$/, "").split("\n").length : 0;
    return {
      artifacts: [
        {
          ...base,
          status: "ok",
          detail: { kind: "instruction", lines, bytes: read.content.length },
        },
      ],
      error: null,
    };
  }
  if (read.kind === "tooLarge") {
    return {
      artifacts: [
        { ...base, status: "ok", detail: { kind: "instruction", lines: null, bytes: read.bytes } },
      ],
      error: null,
    };
  }
  return {
    artifacts: [
      {
        ...base,
        status: "malformed",
        detail: { kind: "instruction", lines: null, bytes: read.bytes ?? null },
      },
    ],
    error: null,
  };
}

export function scanSkills(loc: ArtifactLocation, scan: ConfigScan): LocationScan {
  if (scan.status === "missing") return EMPTY;
  if (scan.status === "unreadable") {
    return { artifacts: [], error: scanError(loc, scan.error) };
  }

  const artifacts: HarnessArtifact[] = [];
  for (const entry of scan.entries) {
    if (IGNORED_ENTRY_NAMES.has(entry.name)) continue;
    if (isBackupName(entry.name)) continue;
    const isFileSkill = !entry.isDir && /\.md(\.disabled)?$/i.test(entry.name);
    if (!entry.isDir && !isFileSkill && !entry.orphaned) continue;

    const { display, enabled } = splitDisabled(entry.name);
    const name = entry.isDir ? display : stripExtension(display);
    const manifestPath = entry.orphaned ? null : entry.isDir ? findManifest(entry) : entry.path;

    artifacts.push({
      id: artifactId(loc.cli, loc.scope, "skill", name),
      cli: loc.cli,
      scope: loc.scope,
      kind: "skill",
      name,
      path: entry.path,
      source: sourceFor(entry),
      enabled,
      status: entry.orphaned ? "orphaned-symlink" : "ok",
      detail: { kind: "skill", manifestPath },
    });
  }
  return { artifacts, error: null };
}

function findManifest(entry: ConfigDirEntry): string | null {
  const manifest = entry.children?.find((child) => child.name.toLowerCase() === "skill.md");
  return manifest?.path ?? null;
}

export function scanSubagents(loc: ArtifactLocation, scan: ConfigScan): LocationScan {
  if (scan.status === "missing") return EMPTY;
  if (scan.status === "unreadable") {
    return { artifacts: [], error: scanError(loc, scan.error) };
  }

  const artifacts: HarnessArtifact[] = [];
  const subagentFile = loc.cli === "codex"
    ? /\.(?:md|toml)(?:\.disabled)?$/i
    : /\.md(?:\.disabled)?$/i;
  for (const entry of scan.entries) {
    if (IGNORED_ENTRY_NAMES.has(entry.name)) continue;
    if (isBackupName(entry.name)) continue;
    if (entry.isDir) continue;
    if (!subagentFile.test(entry.name)) continue;

    const { display, enabled } = splitDisabled(entry.name);
    const name = stripExtension(display);

    artifacts.push({
      id: artifactId(loc.cli, loc.scope, "subagent", name),
      cli: loc.cli,
      scope: loc.scope,
      kind: "subagent",
      name,
      path: entry.path,
      source: sourceFor(entry),
      enabled,
      status: entry.orphaned ? "orphaned-symlink" : "ok",
    });
  }
  return { artifacts, error: null };
}

export function scanMcp(loc: ArtifactLocation, read: FileRead): LocationScan {
  const format = loc.format === "toml" ? "toml" : loc.format === "jsonc" ? "jsonc" : "json";
  const key = loc.mcpKeyPath ?? "mcpServers";

  if (read.kind !== "text") {
    return { artifacts: [malformedMcp(loc, format)], error: null };
  }

  let servers: ParsedServer[];
  if (format === "toml") {
    servers = parseTomlServers(read.content, key);
  } else {
    try {
      servers = parseJsonServers(read.content, key);
    } catch {
      return { artifacts: [malformedMcp(loc, format)], error: null };
    }
  }

  const artifacts = servers.map((server) => {
    const detail: McpServerDetail = {
      kind: "mcp-server",
      server: server.name,
      configPath: loc.path,
      format,
      transport: server.transport,
      command: server.command,
    };
    return {
      id: artifactId(loc.cli, loc.scope, "mcp-server", server.name),
      cli: loc.cli,
      scope: loc.scope,
      kind: "mcp-server" as const,
      name: server.name,
      path: loc.path,
      source: { via: "file" as const },
      enabled: true,
      status: "ok" as const,
      detail,
    };
  });
  return { artifacts, error: null };
}

type ParsedServer = { name: string; transport: string | null; command: string | null };

function malformedMcp(
  loc: ArtifactLocation,
  format: McpServerDetail["format"],
): HarnessArtifact {
  const name = nativeBasename(loc.path);
  return {
    id: artifactId(loc.cli, loc.scope, "mcp-server", name),
    cli: loc.cli,
    scope: loc.scope,
    kind: "mcp-server",
    name,
    path: loc.path,
    source: { via: "file" },
    enabled: true,
    status: "malformed",
    detail: { kind: "mcp-server", server: "", configPath: loc.path, format, transport: null, command: null },
  };
}

function parseJsonServers(content: string, key: string): ParsedServer[] {
  const root = JSON.parse(content) as Record<string, unknown>;
  const map = root?.[key];
  if (!map || typeof map !== "object") return [];
  const servers: ParsedServer[] = [];
  for (const [name, raw] of Object.entries(map as Record<string, unknown>)) {
    const def = (raw ?? {}) as Record<string, unknown>;
    const command = typeof def.command === "string" ? def.command : null;
    const url = typeof def.url === "string" ? def.url : null;
    const transport =
      typeof def.type === "string" ? def.type : command ? "stdio" : url ? "http" : null;
    servers.push({ name, transport, command: command ?? url });
  }
  return servers;
}

function parseTomlServers(content: string, key: string): ParsedServer[] {
  const header = new RegExp(`^\\s*\\[\\s*${escapeRegExp(key)}\\.([^\\]]+?)\\s*\\]\\s*$`);
  const servers: ParsedServer[] = [];
  const seen = new Set<string>();
  for (const line of content.split(/\r?\n/)) {
    const match = header.exec(line);
    if (!match) continue;
    const name = match[1].trim().replace(/^["']|["']$/g, "");
    if (name && !seen.has(name)) {
      seen.add(name);
      servers.push({ name, transport: null, command: null });
    }
  }
  return servers;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function buildInventory(scannedAt: number, scans: LocationScan[]): HarnessInventory {
  const artifacts: HarnessArtifact[] = [];
  const errors: HarnessScanError[] = [];
  for (const scan of scans) {
    artifacts.push(...scan.artifacts);
    if (scan.error) errors.push(scan.error);
  }
  return { scannedAt, artifacts, errors };
}

export async function scanInventory(
  adapters: readonly {
    detect: (scope: HScope, ctx: SCtx) => Promise<ArtifactLocation[]>;
    scan: (loc: ArtifactLocation, ctx: SCtx) => Promise<LocationScan>;
  }[],
  scope: HScope,
  ctx: SCtx,
  now: () => number = Date.now,
): Promise<HarnessInventory> {
  const scans: LocationScan[] = [];
  for (const adapter of adapters) {
    const locations = await adapter.detect(scope, ctx);
    for (const loc of locations) {
      scans.push(await adapter.scan(loc, ctx));
    }
  }
  return buildInventory(now(), scans);
}

type HScope = HarnessArtifact["scope"];
type SCtx = import("./model").ScanContext;
