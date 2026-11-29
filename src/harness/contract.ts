import type {
  ArtifactKind,
  HarnessArtifact,
  HarnessScanError,
  HarnessScope,
  ScanContext,
} from "./model";
import type { McpKeyPath } from "./merge";
import type { ConfigFileHash, ConfigInstallFile } from "../ipc/contract";

export type ArtifactLocation = {
  cli: string;
  scope: HarnessScope;
  kind: ArtifactKind;
  container: "file" | "dir";
  path: string;
  format?: "markdown" | "json" | "jsonc" | "toml";
  mcpKeyPath?: string;
};

export type LocationScan = {
  artifacts: HarnessArtifact[];
  error: HarnessScanError | null;
};

export type DiffHunk = {
  before: string;
  after: string;
  context?: string;
};

export type ConfigChange = {
  path: string;
  format: "markdown" | "json" | "jsonc" | "toml" | "dir-rename" | "skill-dir";
  before: string;
  after: string;
  diff: DiffHunk[];
  backupPath: string;
  touchedKeys?: string[];
  mcpOperation?: "add" | "update" | "remove";
  fileOperation?: "write" | "remove";
  projectRoot: string;
  expectedHash?: string;
  isNewFile?: boolean;
  skillOperation?: "install" | "update" | "remove";
  files?: ConfigInstallFile[];
  expectedFiles?: ConfigFileHash[] | null;
};

export type ChangeReceipt = {
  path: string;
  backupPath: string;
  appliedAt: number;
  hash: string;
  change: ConfigChange;
};

export type VerifyResult = { ok: true } | { ok: false; reason: string };

export type InstructionEditPayload = {
  path: string;
  newText: string;
  format?: "markdown" | "json" | "jsonc" | "toml";
  expectedText?: string;
  expectedMissing?: boolean;
};

export type RemoveFilePayload = {
  path: string;
  expectedText: string;
  expectedMissing: boolean;
  format: "markdown" | "json" | "jsonc" | "toml";
};

export type McpServerPayload = {
  path: string;
  format: "json" | "jsonc" | "toml";
  keyPath: McpKeyPath;
  server: { name: string; config: Record<string, unknown> };
  expectedText?: string;
  expectedMissing?: boolean;
};

export type AddMcpServerPayload = McpServerPayload;

export type SkillDirPayload = {
  skillId: string;
  targetPath: string;
  operation: "install" | "update" | "remove";
  files?: ConfigInstallFile[];
  expectedFiles: ConfigFileHash[] | null;
};

export type HarnessChangeRequest = {
  artifactId: string;
  action:
    | "enable"
    | "disable"
    | "edit"
    | "remove-file"
    | "add-mcp-server"
    | "remove-mcp-server"
    | "install-skill"
    | "update-skill"
    | "remove-skill";
  projectRoot: string;
  artifact?: HarnessArtifact;
  payload?: InstructionEditPayload | RemoveFilePayload | AddMcpServerPayload | unknown;
};

export interface HarnessAdapter {
  readonly cli: string;
  detect(scope: HarnessScope, ctx: ScanContext): Promise<ArtifactLocation[]>;
  scan(loc: ArtifactLocation, ctx: ScanContext): Promise<LocationScan>;
  plan(change: HarnessChangeRequest): Promise<ConfigChange>;
  apply(change: ConfigChange): Promise<ChangeReceipt>;
  verify(receipt: ChangeReceipt): Promise<VerifyResult>;
  restore(receipt: ChangeReceipt): Promise<void>;
}
