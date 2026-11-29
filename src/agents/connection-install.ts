import type { McpServerSpec } from "../harness/merge";
import type { HarnessInventory, McpServerDetail } from "../harness/model";
import type { McpTarget } from "../store/harness";
import { catalogEntry } from "./connections-catalog";
import type { AgentConnection, ConnectionTransport } from "./connection";

export type McpDialect = "claude-json" | "opencode-json" | "toml";

export function dialectForTarget(target: Pick<McpTarget, "format" | "keyPath">): McpDialect | null {
  const key = typeof target.keyPath === "string" ? target.keyPath : target.keyPath.join(".");
  if (target.format === "json" && key === "mcpServers") return "claude-json";
  if (target.format === "json" && key === "mcp") return "opencode-json";
  if (target.format === "toml" && key === "mcp_servers") return "toml";
  return null;
}

export function connectionServerName(connection: AgentConnection): string {
  if (connection.source === "catalog" && connection.catalogId) {
    const entry = catalogEntry(connection.catalogId);
    if (entry) return entry.serverName;
  }
  const sanitized = connection.name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return sanitized || "mcp-server";
}

export type ConnectionMapping =
  | { ok: true; spec: McpServerSpec }
  | { ok: false; reason: string };

function configFor(
  transport: ConnectionTransport,
  dialect: McpDialect,
): Record<string, unknown> | null {
  switch (dialect) {
    case "claude-json":
      if (transport.kind === "http") return { type: "http", url: transport.url };
      return transport.args.length > 0
        ? { command: transport.command, args: transport.args }
        : { command: transport.command };
    case "opencode-json":
      if (transport.kind === "http") {
        return { type: "remote", url: transport.url, enabled: true };
      }
      return {
        type: "local",
        command: [transport.command, ...transport.args],
        enabled: true,
      };
    case "toml":
      if (transport.kind === "http") return { url: transport.url };
      return transport.args.length > 0
        ? { command: transport.command, args: transport.args }
        : { command: transport.command };
  }
}

export function mapConnectionToTarget(
  connection: AgentConnection,
  target: Pick<McpTarget, "format" | "keyPath">,
): ConnectionMapping {
  const dialect = dialectForTarget(target);
  if (!dialect) {
    return { ok: false, reason: "Ködade doesn't know this config's MCP format." };
  }
  const config = configFor(connection.transport, dialect);
  if (!config) {
    return {
      ok: false,
      reason:
        "This CLI's config can't express this connection's transport — install " +
        "it with the CLI's own tooling instead.",
    };
  }
  return { ok: true, spec: { name: connectionServerName(connection), config } };
}

export type InstalledProbe = {
  cli: string;
  server: string;
  path: string;
};

export function probesFromInventory(inventory: HarnessInventory | null): InstalledProbe[] {
  if (!inventory) return [];
  const probes: InstalledProbe[] = [];
  for (const artifact of inventory.artifacts) {
    if (artifact.kind !== "mcp-server" || artifact.status !== "ok") continue;
    const detail = artifact.detail as McpServerDetail | undefined;
    if (!detail || detail.kind !== "mcp-server" || !detail.server) continue;
    probes.push({ cli: artifact.cli, server: detail.server, path: detail.configPath });
  }
  return probes;
}
