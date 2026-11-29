export type HarnessScope = "global" | "project";

export type ArtifactKind = "instruction" | "skill" | "subagent" | "mcp-server";

export type ArtifactStatus = "ok" | "unreadable" | "malformed" | "orphaned-symlink";

export type ArtifactSource =
  | { via: "file" }
  | { via: "dir" }
  | { via: "symlink"; target: string };

export type InstructionDetail = {
  kind: "instruction";
  lines: number | null;
  bytes: number | null;
};

export type SkillDetail = {
  kind: "skill";
  manifestPath: string | null;
};

export type McpServerDetail = {
  kind: "mcp-server";
  server: string;
  configPath: string;
  format: "json" | "jsonc" | "toml";
  transport: string | null;
  command: string | null;
};

export type ArtifactDetail = InstructionDetail | SkillDetail | McpServerDetail;

export type HarnessArtifact = {
  id: string;
  cli: string;
  scope: HarnessScope;
  kind: ArtifactKind;
  name: string;
  path: string;
  source: ArtifactSource;
  enabled: boolean;
  status: ArtifactStatus;
  canonicalGroupId?: string;
  detail?: ArtifactDetail;
};

export type HarnessScanError = {
  cli: string;
  scope: HarnessScope;
  kind: ArtifactKind;
  path: string;
  message: string;
};

export type HarnessInventory = {
  scannedAt: number;
  artifacts: HarnessArtifact[];
  errors: HarnessScanError[];
};

export type ScanContext = {
  home: string;
  platform: "mac" | "windows" | "linux";
  projectRoot: string;
  appDataRoaming?: string | null;
  appDataLocal?: string | null;
};

export function artifactId(
  cli: string,
  scope: HarnessScope,
  kind: ArtifactKind,
  relpath: string,
): string {
  return `${cli}:${scope}:${kind}:${relpath}`;
}
