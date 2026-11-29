import { nativeJoin } from "../platform/native-path";
import type { HarnessScope, ScanContext } from "./model";
import type { ArtifactLocation } from "./contract";

export type PathBase = "home" | "projectRoot" | "appDataRoaming" | "appDataLocal";

export type PathTemplate = {
  base: PathBase;
  segments: string[];
  windows?: { base: PathBase; segments: string[] };
};

export type HarnessMcpLocation = {
  scope: HarnessScope;
  template: PathTemplate;
  format: "json" | "jsonc" | "toml";
  keyPath: string;
};

export type HarnessLocations = {
  instruction: {
    global?: PathTemplate | PathTemplate[];
    project?: PathTemplate | PathTemplate[];
  };
  skills?: {
    global?: PathTemplate[];
    project?: PathTemplate[];
    install?: { global?: PathTemplate; project?: PathTemplate };
  };
  subagents?: { global?: PathTemplate; project?: PathTemplate };
  mcp?: HarnessMcpLocation[];
};

function baseValue(base: PathBase, ctx: ScanContext): string {
  switch (base) {
    case "home":
      return ctx.home;
    case "projectRoot":
      return ctx.projectRoot;
    case "appDataRoaming":
      return ctx.appDataRoaming ?? ctx.home;
    case "appDataLocal":
      return ctx.appDataLocal ?? ctx.home;
  }
}

export function resolveTemplate(template: PathTemplate, ctx: ScanContext): string {
  const effective = ctx.platform === "windows" && template.windows ? template.windows : template;
  const base = baseValue(effective.base, ctx);
  return effective.segments.reduce((path, segment) => nativeJoin(path, segment), base);
}

export function resolveLocations(
  cli: string,
  harness: HarnessLocations,
  scope: HarnessScope,
  ctx: ScanContext,
): ArtifactLocation[] {
  const locations: ArtifactLocation[] = [];

  const instruction = harness.instruction[scope];
  const instructions = instruction ? (Array.isArray(instruction) ? instruction : [instruction]) : [];
  for (const template of instructions) {
    locations.push({
      cli,
      scope,
      kind: "instruction",
      container: "file",
      path: resolveTemplate(template, ctx),
      format: "markdown",
    });
  }

  for (const template of harness.skills?.[scope] ?? []) {
    locations.push({
      cli,
      scope,
      kind: "skill",
      container: "dir",
      path: resolveTemplate(template, ctx),
    });
  }

  const subagents = harness.subagents?.[scope];
  if (subagents) {
    locations.push({
      cli,
      scope,
      kind: "subagent",
      container: "dir",
      path: resolveTemplate(subagents, ctx),
    });
  }

  for (const mcp of harness.mcp ?? []) {
    if (mcp.scope !== scope) continue;
    locations.push({
      cli,
      scope,
      kind: "mcp-server",
      container: "file",
      path: resolveTemplate(mcp.template, ctx),
      format: mcp.format,
      mcpKeyPath: mcp.keyPath,
    });
  }

  return locations;
}
