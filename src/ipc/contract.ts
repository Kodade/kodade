export const CMD = {
  spawn: "pty_spawn",
  write: "pty_write",
  resize: "pty_resize",
  kill: "pty_kill",
  storageRead: "storage_read",
  storageWrite: "storage_write",
  storageReadDoc: "storage_read_doc",
  storageWriteDoc: "storage_write_doc",
  storageDeleteDoc: "storage_delete_doc",
  agentStart: "agent_start",
  agentSend: "agent_send",
  agentEnd: "agent_end",
  agentCancel: "agent_cancel",
  agentListLive: "agent_list_live",
  isDir: "fs_is_dir",
  canonicalize: "fs_canonicalize",
  listDir: "fs_list_dir",
  readFile: "fs_read_file",
  writeFile: "fs_write_file",
  watch: "fs_watch",
  unwatch: "fs_unwatch",
  kodworkLedgerBegin: "kodwork_ledger_begin",
  kodworkLedgerFinish: "kodwork_ledger_finish",
  kodworkLedgerAccept: "kodwork_ledger_accept",
  kodworkLedgerRestore: "kodwork_ledger_restore",
  createFile: "fs_create_file",
  createDir: "fs_create_dir",
  rename: "fs_rename",
  trash: "fs_trash",
  reveal: "fs_reveal",
  openUrl: "open_url",
  shellName: "shell_name",
  detectProvider: "detect_provider",
  ptyForeground: "pty_foreground",
  runGh: "run_gh",
  runGit: "run_git",
  browserCreate: "browser_create",
  browserNavigate: "browser_navigate",
  browserBack: "browser_back",
  browserForward: "browser_forward",
  browserReload: "browser_reload",
  browserSetBounds: "browser_set_bounds",
  browserShow: "browser_show",
  browserHide: "browser_hide",
  browserDestroy: "browser_destroy",
  browserAgentReady: "browser_agent_ready",
  voxInit: "vox_init",
  voxStart: "vox_start",
  voxStop: "vox_stop",
  voxCancel: "vox_cancel",
  voxTeardown: "vox_teardown",
  voxDownloadModel: "vox_download_model",
  voxRelocateModel: "vox_relocate_model",
  voxListInputDevices: "vox_list_input_devices",
  localModeldStatus: "local_modeld_status",
  localModeldStart: "local_modeld_start",
  localModeldStop: "local_modeld_stop",
  localDownloadModel: "local_download_model",
  localModelPath: "local_model_path",
  localValidateModel: "local_validate_model",
  openMicrophonePrivacySettings: "open_microphone_privacy_settings",
  configScan: "config_scan",
  configRead: "config_read",
  configReadOptionalText: "config_read_optional_text",
  configBaselineText: "config_baseline_text",
  configEnv: "config_env",
  configWrite: "config_write",
  configRemoveFile: "config_remove_file",
  configBackup: "config_backup",
  configRestore: "config_restore",
  kodSkillsPackRead: "kodskills_pack_read",
  configDirSnapshot: "config_dir_snapshot",
  configExternalSkillSnapshot: "config_external_skill_snapshot",
  configInstallDir: "config_install_dir",
  configRemoveDir: "config_remove_dir",
  configRestoreDir: "config_restore_dir",
  projectSkillPick: "project_skill_pick",
  memoryRegisterWorkspace: "memory_register_workspace",
  memoryResolveWorkspace: "memory_resolve_workspace",
  memoryListWorkspaces: "memory_list_workspaces",
  memoryRelinkWorkspace: "memory_relink_workspace",
  memoryProjectsVault: "memory_projects_vault",
  memoryRegisterProjectsVault: "memory_register_projects_vault",
  memoryWorkspaceProjectMapping: "memory_workspace_project_mapping",
  memoryWorkspaceKnowledgeSurface: "memory_workspace_knowledge_surface",
  memoryEnableLocalKnowledge: "memory_enable_local_knowledge",
  memoryDisableLocalKnowledge: "memory_disable_local_knowledge",
  memoryMapWorkspaceToProject: "memory_map_workspace_to_project",
  memoryProjectWorkspaceMappings: "memory_project_workspace_mappings",
  memoryPreviewProjectScaffold: "memory_preview_project_scaffold",
  memoryApplyProjectScaffold: "memory_apply_project_scaffold",
  memoryPreviewLegacyMigration: "memory_preview_legacy_migration",
  memoryApplyLegacyMigration: "memory_apply_legacy_migration",
  memoryRollbackLegacyMigration: "memory_rollback_legacy_migration",
  memoryOpenProjectInObsidian: "memory_open_project_in_obsidian",
  memoryContext: "memory_context",
  memorySearch: "memory_search",
  memoryGet: "memory_get",
  memoryListDeleted: "memory_list_deleted",
  memoryRemember: "memory_remember",
  memoryRevise: "memory_revise",
  memoryForget: "memory_forget",
  memoryRestore: "memory_restore",
  memoryCheckpoint: "memory_checkpoint",
  memorySearchCheckpoints: "memory_search_checkpoints",
  memoryWorkingStatus: "memory_working_status",
  memoryActivateWorking: "memory_activate_working",
  memorySyncWorking: "memory_sync_working",
  memoryObserveCommit: "memory_observe_commit",
  memoryAudit: "memory_audit",
  memorySetRetention: "memory_set_retention",
  memoryRunRetention: "memory_run_retention",
  memoryDrainRetention: "memory_drain_retention",
  memoryExportToDirectory: "memory_export_to_directory",
  memoryPurgeWorkspace: "memory_purge_workspace",
  memoryRecordActivity: "memory_record_activity",
  memoryDatabasePath: "memory_database_path",
  memoryMcpBinaryPath: "memory_mcp_binary_path",
  memoryMcpHealth: "memory_mcp_health",
  sshDetect: "ssh_detect",
  sshConfigRead: "ssh_config_read",
  sshListDir: "ssh_list_dir",
  sshExec: "ssh_exec",
} as const;

export const EVENT = {
  output: "pty://output",
  exit: "pty://exit",
  agentEvent: "agent://event",
  agentExit: "agent://exit",
  fsChanged: "fs://changed",
  browserNavigated: "browser://navigated",
  browserAgentActivate: "browser://agent-activate",
  voxError: "vox://error",
} as const;

export type SpawnArgs = {
  id: string;
  cwd: string;
  cols: number;
  rows: number;
};

export type WriteArgs = {
  id: string;
  data: string;
};

export type ResizeArgs = {
  id: string;
  cols: number;
  rows: number;
};

export type KillArgs = {
  id: string;
};

export type OutputEvent = {
  id: string;
  data: string;
};

export type ExitEvent = {
  id: string;
  code: number | null;
};

export type AgentStartArgs = {
  id: string;
  cwd: string;
  bin: string;
  args: string[];
  stdin?: string;
};

export type AgentSendArgs = {
  id: string;
  data: string;
};

export type AgentCancelArgs = {
  id: string;
};

export type AgentLiveRun = { id: string };

export type AgentEvent = {
  id: string;
  line: string;
};

export type AgentExitEvent = {
  id: string;
  code: number | null;
  stderr: string;
};

export type VoxEvent =
  | { type: "level"; rms: number }
  | { type: "state"; state: "capturing" | "transcribing" }
  | { type: "partial"; text: string }
  | { type: "error"; message: string };

export type VoxInitArgs = { modelPath: string; deviceName?: string | null };
export type VoxInitResult = {
  device: string | null;
  backend: "metal" | "cpu";
  modelPath: string;
};
export type VoxStartArgs = {
  language?: string | null;
  initialPrompt?: string | null;
  streaming?: boolean;
};
export type VoxStopResult = {
  utteranceId: string;
  text: string;
  durationMs: number;
};
export type VoxDownloadArgs = {
  url: string;
  destPath: string;
  expectedSha256?: string | null;
  modelRoot?: string | null;
};
export type VoxDownloadProgress = { downloaded: number; total: number | null };
export type VoxDownloadResult = { sha256: string; bytes: number };
export type VoxRelocateArgs = {
  fileName: string;
  expectedSha256: string;
  fromModelsDir: string | null;
  toModelsDir: string | null;
};
export type VoxRelocateResult = { installed: boolean; leftoverSource: string | null };
export type VoxErrorEvent = { message: string };

export type DirEntry = {
  name: string;
  path: string;
  isDir: boolean;
};

export type FileRead =
  | { kind: "text"; content: string }
  | { kind: "tooLarge"; bytes: number }
  | { kind: "binary"; bytes?: number };

export type FsChangedEvent = {
  paths: string[];
};

export type DropPosition = {
  x: number;
  y: number;
};

export type FileDropEvent = {
  paths: string[];
  position: DropPosition;
};

export type ConfigDirEntry = {
  name: string;
  path: string;
  isDir: boolean;
  isSymlink: boolean;
  target: string | null;
  orphaned: boolean;
  children: ConfigDirEntry[] | null;
};

export type ConfigScan =
  | { status: "listing"; root: string; rootIsSymlink?: boolean; entries: ConfigDirEntry[] }
  | { status: "missing"; root: string }
  | { status: "unreadable"; root: string; rootIsSymlink?: boolean; error: string };

export type KodSkillsPackBundle = {
  manifest: string;
  files: { path: string; contents: string }[];
};

export type ProjectSkillSourceBundle = {
  root: string;
  files: { path: string; contents: string }[];
};

export type ConfigFileHash = { path: string; sha256: string };
export type ConfigInstallFile = ConfigFileHash & { contents: string };
export type ConfigDirSnapshot =
  | { status: "missing"; path: string }
  | { status: "snapshot"; path: string; files: ConfigFileHash[] };

export type ConfigEnv = {
  home: string;
  platform: "mac" | "windows";
  appDataRoaming: string | null;
  appDataLocal: string | null;
};

export interface ConfigIpc {
  scan(root: string, projectRoot: string): Promise<ConfigScan>;
  read(path: string, projectRoot: string): Promise<FileRead>;
  readOptionalText(path: string, projectRoot: string): Promise<string | null>;
  baselineText(path: string, expectedHash: string, projectRoot: string): Promise<string>;
  env(): Promise<ConfigEnv>;
  write(
    path: string,
    contents: string,
    expectedHash: string,
    projectRoot: string,
  ): Promise<string>;
  removeFile(path: string, expectedHash: string, projectRoot: string): Promise<void>;
  backup(path: string, projectRoot: string): Promise<string>;
  restore(path: string, backupPath: string, projectRoot: string): Promise<void>;

  kodSkillsPackRead(): Promise<KodSkillsPackBundle>;
  dirSnapshot(path: string, projectRoot: string): Promise<ConfigDirSnapshot>;
  externalSkillSnapshot(path: string, projectRoot: string): Promise<ConfigFileHash[]>;
  installDir(
    path: string,
    files: ConfigInstallFile[],
    expectedFiles: ConfigFileHash[] | null,
    projectRoot: string,
  ): Promise<string>;
  removeDir(
    path: string,
    expectedFiles: ConfigFileHash[],
    projectRoot: string,
    keepBackup: boolean,
  ): Promise<string>;
  restoreDir(
    path: string,
    backupPath: string,
    expectedFiles: ConfigFileHash[] | null,
    projectRoot: string,
  ): Promise<void>;
}

export type Unlisten = () => void;

export interface PtyIpc {
  spawn(args: SpawnArgs): Promise<void>;
  write(args: WriteArgs): Promise<void>;
  resize(args: ResizeArgs): Promise<void>;
  kill(args: KillArgs): Promise<void>;
  onOutput(handler: (e: OutputEvent) => void): Promise<Unlisten>;
  onExit(handler: (e: ExitEvent) => void): Promise<Unlisten>;
}

export interface VoxIpc {
  init(args: VoxInitArgs): Promise<VoxInitResult>;
  start(args: VoxStartArgs, onEvent: (event: VoxEvent) => void): Promise<string>;
  stop(): Promise<VoxStopResult>;
  cancel(): Promise<void>;
  teardown(): Promise<void>;
  downloadModel(
    args: VoxDownloadArgs,
    onProgress: (progress: VoxDownloadProgress) => void,
  ): Promise<VoxDownloadResult>;
  onError(handler: (event: VoxErrorEvent) => void): Promise<Unlisten>;
  modelPath(fileName: string, modelsDir?: string | null): Promise<string>;
  deleteModel(path: string, modelsDir?: string | null): Promise<void>;
  relocateModel(args: VoxRelocateArgs): Promise<VoxRelocateResult>;
  listInputDevices(): Promise<string[]>;
}

export type LocalDaemonStatus = {
  running: boolean;
  managed: boolean;
  port: number;
  binaryPath: string | null;
  cliPath: string | null;
  token: string | null;
  message: string | null;
};
export type LocalDownloadArgs = {
  url: string;
  fileName: string;
  expectedSha256: string;
};
export type LocalDownloadProgress = { downloaded: number; total: number | null };
export type LocalDownloadResult = { path: string; sha256: string; bytes: number };
export type LocalModelPathInfo = { path: string; bytes: number; format: "gguf" | "mlx" };

export interface LocalIpc {
  status(): Promise<LocalDaemonStatus>;
  start(port?: number): Promise<LocalDaemonStatus>;
  stop(): Promise<void>;
  downloadModel(
    args: LocalDownloadArgs,
    onProgress: (progress: LocalDownloadProgress) => void,
  ): Promise<LocalDownloadResult>;
  modelPath(fileName: string): Promise<string>;
  validateModel(path: string): Promise<LocalModelPathInfo>;
}

export interface AgentIpc {
  start(args: AgentStartArgs): Promise<void>;
  send(args: AgentSendArgs): Promise<void>;
  end?(args: AgentCancelArgs): Promise<void>;
  cancel(args: AgentCancelArgs): Promise<void>;
  listLive(): Promise<AgentLiveRun[]>;
  onEvent(handler: (e: AgentEvent) => void): Promise<Unlisten>;
  onExit(handler: (e: AgentExitEvent) => void): Promise<Unlisten>;
}

export interface StorageIpc {
  read(): Promise<string | null>;
  write(contents: string): Promise<void>;
  readDoc(name: string): Promise<string | null>;
  writeDoc(name: string, contents: string): Promise<void>;
  deleteDoc(name: string): Promise<void>;
}

export interface PlatformIpc {
  pickFolder(): Promise<string | null>;
  pickProjectSkill(): Promise<ProjectSkillSourceBundle | null>;
  onFileDrop(handler: (drop: FileDropEvent) => void): Promise<Unlisten>;
  isDir(path: string): Promise<boolean>;
  canonicalize(path: string): Promise<string>;
  shellName(): Promise<string>;
}

export interface ProviderIpc {
  detect(bin: string): Promise<string | null>;
}

export interface ForegroundIpc {
  foreground(id: string): Promise<string | null>;
}

export interface ExternalUrlIpc {
  openUrl(url: string): Promise<void>;
  openMicrophonePrivacySettings(): Promise<void>;
}

export type GhOutput = { stdout: string; stderr: string };

export interface GithubIpc {
  run(projectRoot: string, args: string[]): Promise<GhOutput>;
}

export type GitOutput = { stdout: string; stderr: string };

export interface GitIpc {
  run(projectRoot: string, args: string[]): Promise<GitOutput>;
}

export type KodworkNativeFile = {
  path: string;
  relativePath: string;
  change: "added" | "modified" | "deleted";
  binary: boolean;
  before: string | null;
  after: string | null;
  adds: number;
  dels: number;
};

export type KodworkNativeReview = {
  kind: "git" | "folder";
  files: KodworkNativeFile[];
  fingerprint: string;
};

export interface KodworkIpc {
  begin(taskId: string, root: string): Promise<void>;
  finish(taskId: string): Promise<KodworkNativeReview>;
  accept(taskId: string): Promise<void>;
  restore(taskId: string): Promise<void>;
}

export type BrowserBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type BrowserNavigatedEvent = { id: string; url: string };
export type BrowserAgentActivateEvent = {
  projectRoot: string;
  url: string | null;
};

export interface BrowserIpc {
  create(id: string, url: string, bounds: BrowserBounds): Promise<void>;
  navigate(id: string, url: string): Promise<void>;
  back(id: string): Promise<void>;
  forward(id: string): Promise<void>;
  reload(id: string): Promise<void>;
  setBounds(id: string, bounds: BrowserBounds): Promise<void>;
  show(id: string): Promise<void>;
  hide(id: string): Promise<void>;
  destroy(id: string): Promise<void>;
  agentReady(projectRoot: string | null): Promise<void>;
  onNavigated(handler: (event: BrowserNavigatedEvent) => void): Promise<Unlisten>;
  onAgentActivate(handler: (event: BrowserAgentActivateEvent) => void): Promise<Unlisten>;
}

export type SshDetectResult = { path: string; version: string };

export type SshExecResult = {
  status: number | null;
  stdout: string;
  stderr: string;
  truncated: boolean;
  stdoutLossy: boolean;
};

export interface SshIpc {
  detect(): Promise<SshDetectResult>;
  readConfig(path?: string): Promise<string | null>;
  listDir(path?: string): Promise<string[] | null>;
  exec(host: string, argv: string[], timeoutMs: number): Promise<SshExecResult>;
}

export interface FilesIpc {
  listDir(path: string): Promise<DirEntry[]>;
  readFile(path: string): Promise<FileRead>;
  writeFile(path: string, contents: string): Promise<void>;
  watch(root: string, generation: number): Promise<void>;
  unwatch(generation: number): Promise<void>;
  onChanged(handler: (e: FsChangedEvent) => void): Promise<Unlisten>;

  createFile(root: string, path: string): Promise<void>;
  createDir(root: string, path: string): Promise<void>;
  rename(root: string, from: string, to: string): Promise<void>;
  trash(root: string, path: string): Promise<void>;
  reveal(root: string, path: string): Promise<void>;
}

export type MemoryKind = "summary" | "decision" | "task" | "fact" | "preference";
export type MemorySource = "user" | "kodade" | "agent";

export type MemoryWorkspace = {
  id: string;
  canonicalRoot: string;
  displayName: string;
  color: string | null;
  capturePaused: boolean;
  activityRetentionDays: number;
  auditRetentionDays: number;
  tombstoneRetentionDays: number;
  createdAt: number;
  updatedAt: number;
};

export type LogicalProject = {
  id: string;
  displayName: string;
  folderExists: boolean;
};

export type ProjectsVault = {
  canonicalRoot: string;
  projects: LogicalProject[];
  createdAt: number;
  updatedAt: number;
};

export type KnowledgeSurfaceMode = "vault" | "local";

export type WorkspaceKnowledgeSurface = {
  workspaceId: string;
  mode: KnowledgeSurfaceMode;
  projectId: string;
  projectDisplayName: string;
  knowledgeRoot: string;
  createdAt: number;
  updatedAt: number;
};

export type WorkspaceProjectMapping = {
  workspaceId: string;
  projectId: string;
  workspaceRoot: string;
  workspaceDisplayName: string;
  projectDisplayName: string;
  createdAt: number;
  updatedAt: number;
};

export type ScaffoldOperationKind = "createDirectory" | "createFile";

export type ScaffoldOperation = {
  kind: ScaffoldOperationKind;
  relativePath: string;
  content: string | null;
};

export type ProjectScaffoldPlan = {
  workspaceId: string;
  projectId: string;
  projectDisplayName: string;
  mode: KnowledgeSurfaceMode;
  vaultRoot: string;
  fingerprint: string;
  operations: ScaffoldOperation[];
};

export type ProjectScaffoldApply = {
  projectId: string;
  created: ScaffoldOperation[];
};

export type LegacyMigrationStatus =
  | "noLegacy"
  | "ready"
  | "blocked"
  | "complete";

export type LegacyMigrationAction =
  | "create"
  | "append"
  | "replacePlaceholder"
  | "skipDuplicate";

export type LegacyMigrationOperation = {
  action: LegacyMigrationAction;
  sourceKind: string;
  sourceRelativePath: string | null;
  sourceSha256: string;
  targetRelativePath: string;
  expectedTargetSha256: string | null;
  targetSha256: string | null;
  itemCount: number;
  conflict: string | null;
};

export type LegacyMigrationPlan = {
  schema: number;
  status: LegacyMigrationStatus;
  workspaceId: string;
  projectId: string;
  projectDisplayName: string;
  fingerprint: string;
  migrationId: string | null;
  manifestSha256: string | null;
  sources: Array<{
    workspaceId: string;
    workspaceDisplayName: string;
    snapshotCount: number;
  }>;
  sourceSnapshots: Array<{ kind: string; sha256: string }>;
  counts: {
    sourceFiles: number;
    memories: number;
    checkpoints: number;
    operations: number;
    duplicates: number;
    conflicts: number;
  };
  operations: LegacyMigrationOperation[];
  systemOperations: Array<{
    sequence: number;
    kind: string;
    target: string;
    localOnly: boolean;
  }>;
  canApply: boolean;
  sourceRetained: boolean;
  createsLocalRecoveryBackup: boolean;
  writesCutoverLast: boolean;
  recovery: {
    migrationId: string;
    manifestSha256: string;
    phase:
      | "prepared"
      | "markdownWritten"
      | "cutover"
      | "complete"
      | "rollingBack";
    canRetry: boolean;
    canRollback: boolean;
  } | null;
};

export type LegacyMigrationApply = {
  projectId: string;
  migrationId: string;
  manifestSha256: string;
  written: number;
  skipped: number;
  backupPath: string;
  sourceRetained: boolean;
};

export type LegacyMigrationRollback = {
  projectId: string;
  migrationId: string;
  restored: number;
  removed: number;
  sourceRetained: boolean;
};

export type MemoryMcpBinaryPath = {
  path: string | null;
  exists: boolean;
};

export type MemoryMcpHealth = {
  ok: boolean;
  client: "claude" | "codex";
  access: "read-only" | "read-write";
  action:
    | "setupProjectKnowledge"
    | "migrateLegacyMemory"
    | "recoverMigration"
    | null;
  workspaceId: string;
  projectId: string | null;
  stateHash: string | null;
  tools: string[];
  stage: string;
  message: string;
};

export type MemoryLink = { targetId: string; relation: string };

export type MemoryRecord = {
  id: string;
  workspaceId: string;
  kind: MemoryKind;
  title: string;
  body: string;
  source: MemorySource;
  sourceClient: string;
  sessionId: string | null;
  pinned: boolean;
  version: number;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  links: MemoryLink[];
  backlinks: MemoryLink[];
  projectSource?: ProjectKnowledgeProvenance;
};

export type Checkpoint = {
  id: string;
  workspaceId: string;
  summary: string;
  decisions: string[];
  nextActions: string[];
  changedPaths: string[];
  source: MemorySource;
  sourceClient: string;
  sessionId: string | null;
  createdAt: number;
};

export type WorkspaceContext = {
  workspace: MemoryWorkspace;
  latestCheckpoint: Checkpoint | null;
  pinnedDecisions: MemoryRecord[];
  openTasks: MemoryRecord[];
  recentMemories: MemoryRecord[];
  workingMemory?: WorkingMemoryContext | null;
  projectKnowledge?: ProjectKnowledgeContext | null;
};

export type ProjectKnowledgeKind =
  | "project"
  | "state"
  | "worklog"
  | "decision"
  | "knowledge";

export type ProjectKnowledgeSync = {
  status: "current" | "error";
  refreshedAt: number;
  indexedDocuments: number;
  indexHash: string | null;
  truncated: boolean;
  error: string | null;
};

export type ProjectKnowledgeSource = {
  kind: ProjectKnowledgeKind;
  relativePath: string;
  title: string;
  content: string;
  sha256: string;
  modifiedAt: number;
  truncated: boolean;
};

export type ProjectKnowledgeProvenance = {
  projectId: string;
  relativePath: string;
  sha256: string;
};

export type ProjectKnowledgeContext = {
  projectId: string;
  projectDisplayName: string;
  origin: string;
  sync: ProjectKnowledgeSync;
  sources: ProjectKnowledgeSource[];
};

export type WorkingMemoryMode = "commit" | "local";

export type WorkingMemoryStatus = {
  enabled: boolean;
  mode: WorkingMemoryMode;
  directory: string;
  statePath: string;
  worklogPath: string;
  decisionsPath: string;
  lastIndexedAt: number | null;
  lastCommit: string | null;
};

export type WorkingMemoryContext = {
  directory: string;
  state: string;
  recentWorklog: string;
};

export type MemoryQuery = {
  workspaceId: string;
  text: string;
  kinds: MemoryKind[];
  sources: MemorySource[];
  updatedAfter: number | null;
  limit: number;
  offset: number;
};

export type DeletedMemoryQuery = {
  workspaceId: string;
  limit: number;
  offset: number;
};

export type AuditQuery = {
  workspaceId: string;
  targetId: string | null;
  limit: number;
  offset: number;
};

export type MemorySearchHit = {
  id: string;
  workspaceId: string;
  kind: MemoryKind;
  title: string;
  excerpt: string;
  source: MemorySource;
  pinned: boolean;
  version: number;
  updatedAt: number;
  filePath?: string | null;
  projectSource?: ProjectKnowledgeProvenance | null;
};

export type CheckpointQuery = {
  workspaceId: string;
  text: string;
  limit: number;
  offset: number;
};

export type CheckpointSearchHit = {
  id: string;
  workspaceId: string;
  summary: string;
  excerpt: string;
  source: MemorySource;
  sourceClient: string;
  sessionId: string | null;
  createdAt: number;
};

export type Page<T> = {
  items: T[];
  total: number;
  limit: number;
  offset: number;
};

export type NewMemory = {
  workspaceId: string;
  kind: MemoryKind;
  title: string;
  body: string;
  source: MemorySource;
  sourceClient: string;
  sessionId: string | null;
  pinned: boolean;
  idempotencyKey: string | null;
  links: MemoryLink[];
};

export type MemoryRevision = {
  id: string;
  expectedVersion: number;
  kind: MemoryKind;
  title: string;
  body: string;
  pinned: boolean;
  sourceClient: string;
  sessionId: string | null;
  links: MemoryLink[];
};

export type NewCheckpoint = {
  workspaceId: string;
  summary: string;
  decisions: string[];
  nextActions: string[];
  changedPaths: string[];
  source: MemorySource;
  sourceClient: string;
  sessionId: string | null;
  idempotencyKey: string | null;
};

export type Tombstone = {
  id: string;
  workspaceId: string;
  version: number;
  deletedAt: number;
};

export type AuditEntry = {
  id: string;
  workspaceId: string;
  client: string;
  capability: string;
  action: string;
  targetId: string | null;
  sessionId: string | null;
  result: string;
  occurredAt: number;
};

export type RetentionSettings = {
  capturePaused: boolean;
  activityDays: number;
  auditDays: number;
  tombstoneDays: number;
};

export type MutationProvenance = {
  sourceClient: string;
  sessionId: string | null;
};

export type RetentionReport = {
  activityDeleted: number;
  auditDeleted: number;
  tombstonesDeleted: number;
};

export type ExportResult = { markdownPath: string; jsonPath: string };

export type ActivityKind =
  | "projectOpened"
  | "projectClosed"
  | "sessionStarted"
  | "sessionExited"
  | "active"
  | "idle"
  | "fileOpened"
  | "fileSaved"
  | "providerLaunched";

export type NewActivity = {
  workspaceId: string;
  kind: ActivityKind;
  source: string;
  sessionId: string | null;
  relativePath: string | null;
  provider: string | null;
  occurredAt: number | null;
};

export type ActivityEvent = Omit<NewActivity, "occurredAt"> & {
  id: string;
  sequence: number;
  occurredAt: number;
};

export interface MemoryIpc {
  registerWorkspace(root: string, displayName: string, color: string | null): Promise<MemoryWorkspace>;
  resolveWorkspace(root: string): Promise<MemoryWorkspace | null>;
  listWorkspaces(): Promise<MemoryWorkspace[]>;
  relinkWorkspace(
    workspaceId: string,
    expectedRoot: string,
    newRoot: string,
    sourceClient: string,
  ): Promise<MemoryWorkspace>;
  projectsVault(): Promise<ProjectsVault | null>;
  registerProjectsVault(root: string): Promise<ProjectsVault>;
  workspaceProjectMapping(
    workspaceId: string,
  ): Promise<WorkspaceProjectMapping | null>;
  workspaceKnowledgeSurface(
    workspaceId: string,
  ): Promise<WorkspaceKnowledgeSurface | null>;
  enableLocalKnowledge(workspaceId: string): Promise<WorkspaceKnowledgeSurface>;
  disableLocalKnowledge(workspaceId: string): Promise<void>;
  mapWorkspaceToProject(
    workspaceId: string,
    expectedProjectId: string | null,
    projectId: string,
    projectDisplayName: string,
  ): Promise<WorkspaceProjectMapping>;
  projectWorkspaceMappings(
    projectId: string,
  ): Promise<WorkspaceProjectMapping[]>;
  previewProjectScaffold(workspaceId: string): Promise<ProjectScaffoldPlan>;
  applyProjectScaffold(
    workspaceId: string,
    expectedFingerprint: string,
  ): Promise<ProjectScaffoldApply>;
  previewLegacyMigration(workspaceId: string): Promise<LegacyMigrationPlan>;
  applyLegacyMigration(
    workspaceId: string,
    expectedFingerprint: string,
  ): Promise<LegacyMigrationApply>;
  rollbackLegacyMigration(
    workspaceId: string,
    migrationId: string,
    expectedManifestSha256: string,
  ): Promise<LegacyMigrationRollback>;
  openProjectInObsidian(workspaceId: string): Promise<void>;
  context(workspaceId: string): Promise<WorkspaceContext>;
  search(query: MemoryQuery): Promise<Page<MemorySearchHit>>;
  get(id: string): Promise<MemoryRecord>;
  listDeleted(query: DeletedMemoryQuery): Promise<Page<MemoryRecord>>;
  remember(input: NewMemory): Promise<MemoryRecord>;
  revise(input: MemoryRevision, expectedContentHash?: string): Promise<MemoryRecord>;
  forget(
    id: string,
    expectedVersion: number,
    sourceClient: string,
    sessionId: string | null,
    expectedContentHash?: string,
  ): Promise<Tombstone>;
  restore(
    id: string,
    expectedVersion: number,
    sourceClient: string,
    sessionId: string | null,
    expectedContentHash?: string,
  ): Promise<MemoryRecord>;
  checkpoint(input: NewCheckpoint, expectedStateHash?: string): Promise<Checkpoint>;
  searchCheckpoints(query: CheckpointQuery): Promise<Page<CheckpointSearchHit>>;
  workingStatus(workspaceId: string): Promise<WorkingMemoryStatus | null>;
  activateWorking(
    workspaceId: string,
    mode: WorkingMemoryMode,
    exportExisting: boolean,
  ): Promise<WorkingMemoryStatus>;
  syncWorking(workspaceId: string): Promise<number>;
  observeCommit(workspaceId: string, head: string): Promise<Checkpoint | null>;
  audit(query: AuditQuery): Promise<Page<AuditEntry>>;
  setRetention(
    workspaceId: string,
    settings: RetentionSettings,
    provenance: MutationProvenance,
  ): Promise<MemoryWorkspace>;
  runRetention(
    workspaceId: string,
    now: number,
    batchSize: number,
    provenance: MutationProvenance,
  ): Promise<RetentionReport>;
  drainRetention(
    workspaceId: string,
    provenance: MutationProvenance,
  ): Promise<RetentionReport>;
  exportToDirectory(workspaceId: string, destination: string): Promise<ExportResult>;
  purgeWorkspace(workspaceId: string): Promise<void>;
  recordActivity(input: NewActivity): Promise<ActivityEvent | null>;
  databasePath(): Promise<string>;
  mcpBinaryPath(): Promise<MemoryMcpBinaryPath>;
  mcpHealth(
    workspaceId: string,
    client: "claude" | "codex",
    readOnly: boolean,
  ): Promise<MemoryMcpHealth>;
}

export type PlatformCapabilities = {
  browser: boolean;
  pickFolder: boolean;
  voice: boolean;
  revealInOs: boolean;
};
