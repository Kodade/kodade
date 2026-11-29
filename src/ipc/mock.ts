import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

import {
  type ConfigEnv,
  type ConfigIpc,
  type ConfigDirSnapshot,
  type ConfigFileHash,
  type ConfigInstallFile,
  type ConfigScan,
  type KodSkillsPackBundle,
  type KodworkIpc,
  type KodworkNativeReview,
  type ProjectSkillSourceBundle,
  type DirEntry,
  type FileDropEvent,
  type ExitEvent,
  type FileRead,
  type FilesIpc,
  type ForegroundIpc,
  type FsChangedEvent,
  type GitIpc,
  type GitOutput,
  type KillArgs,
  type LocalDaemonStatus,
  type LocalDownloadArgs,
  type AgentCancelArgs,
  type AgentEvent,
  type AgentExitEvent,
  type AgentIpc,
  type AgentLiveRun,
  type AgentSendArgs,
  type AgentStartArgs,
  type LocalDownloadProgress,
  type LocalDownloadResult,
  type LocalIpc,
  type LocalModelPathInfo,
  type OutputEvent,
  type PlatformIpc,
  type ProviderIpc,
  type PtyIpc,
  type ResizeArgs,
  type SpawnArgs,
  type SshDetectResult,
  type SshExecResult,
  type SshIpc,
  type StorageIpc,
  type Unlisten,
  type WriteArgs,
  type VoxDownloadArgs,
  type VoxDownloadProgress,
  type VoxDownloadResult,
  type VoxErrorEvent,
  type VoxEvent,
  type VoxInitArgs,
  type VoxInitResult,
  type VoxIpc,
  type VoxStartArgs,
  type VoxStopResult,
} from "./contract";
import { nativeBasename, nativeDirname } from "../platform/native-path";

export class MockLocalIpc implements LocalIpc {
  statusValue: LocalDaemonStatus = {
    running: false,
    managed: false,
    port: 4470,
    binaryPath: "/tmp/kodade-modeld",
    cliPath: "/tmp/kodade-local.mjs",
    message: null,
  };
  downloads: LocalDownloadArgs[] = [];
  validated = new Map<string, LocalModelPathInfo>();
  starts = 0;
  stops = 0;

  status(): Promise<LocalDaemonStatus> {
    return Promise.resolve({ ...this.statusValue });
  }
  start(_port?: number): Promise<LocalDaemonStatus> {
    this.starts++;
    this.statusValue.running = true;
    this.statusValue.managed = true;
    return this.status();
  }
  stop(): Promise<void> {
    this.stops++;
    this.statusValue.running = false;
    this.statusValue.managed = false;
    return Promise.resolve();
  }
  downloadModel(
    args: LocalDownloadArgs,
    onProgress: (progress: LocalDownloadProgress) => void,
  ): Promise<LocalDownloadResult> {
    this.downloads.push(args);
    onProgress({ downloaded: 1, total: 1 });
    return Promise.resolve({ path: `/models/local/${args.fileName}`, sha256: args.expectedSha256, bytes: 1 });
  }
  validateModel(path: string): Promise<LocalModelPathInfo> {
    const value = this.validated.get(path);
    return value ? Promise.resolve(value) : Promise.reject(new Error("model file was not found"));
  }
  modelPath(fileName: string): Promise<string> {
    return Promise.resolve(`/models/local/${fileName}`);
  }
}

export class MockPtyIpc implements PtyIpc {
  spawns: SpawnArgs[] = [];
  writes: WriteArgs[] = [];
  resizes: ResizeArgs[] = [];
  kills: KillArgs[] = [];

  deferSpawn = false;
  failSpawnWith: unknown = null;

  emitted: OutputEvent[] = [];

  private outputHandlers = new Set<(e: OutputEvent) => void>();
  private exitHandlers = new Set<(e: ExitEvent) => void>();
  private spawnResolvers: (() => void)[] = [];

  spawn(args: SpawnArgs): Promise<void> {
    this.spawns.push(args);
    if (this.failSpawnWith !== null) return Promise.reject(this.failSpawnWith);
    if (!this.deferSpawn) return Promise.resolve();
    return new Promise((resolve) => this.spawnResolvers.push(resolve));
  }
  write(args: WriteArgs): Promise<void> {
    this.writes.push(args);
    return Promise.resolve();
  }
  resize(args: ResizeArgs): Promise<void> {
    this.resizes.push(args);
    return Promise.resolve();
  }
  kill(args: KillArgs): Promise<void> {
    this.kills.push(args);
    return Promise.resolve();
  }

  async onOutput(handler: (e: OutputEvent) => void): Promise<Unlisten> {
    this.outputHandlers.add(handler);
    return () => this.outputHandlers.delete(handler);
  }
  async onExit(handler: (e: ExitEvent) => void): Promise<Unlisten> {
    this.exitHandlers.add(handler);
    return () => this.exitHandlers.delete(handler);
  }

  emitOutput(e: OutputEvent) {
    this.emitted.push(e);
    for (const h of this.outputHandlers) h(e);
  }
  emitExit(e: ExitEvent) {
    for (const h of this.exitHandlers) h(e);
  }
  resolveSpawn() {
    this.spawnResolvers.shift()?.();
  }
}

export class MockVoxIpc implements VoxIpc {
  inits: VoxInitArgs[] = [];
  starts: VoxStartArgs[] = [];
  stops = 0;
  cancels = 0;
  teardowns = 0;
  downloads: VoxDownloadArgs[] = [];
  deletedModels: string[] = [];
  modelPaths = new Map<string, string>();
  nextInit: VoxInitResult = { device: "Built-in Microphone", backend: "cpu", modelPath: "" };
  nextUtteranceId = "utterance-1";
  nextStop: VoxStopResult = { utteranceId: "utterance-1", text: "", durationMs: 1000 };
  nextDownload: VoxDownloadResult = { sha256: "", bytes: 0 };
  downloadProgress: VoxDownloadProgress[] = [];
  failInitWith: unknown = null;
  failStartWith: unknown = null;
  failStopWith: unknown = null;
  failDownloadWith: unknown = null;
  failCancelWith: unknown = null;
  failTeardownWith: unknown = null;
  failDeleteModelWith: unknown = null;
  failListInputDevicesWith: unknown = null;
  deferInit = false;
  deferStart = false;
  deferDownload = false;
  autoCaptureState = true;
  operations: string[] = [];
  modelPathCalls: { fileName: string; modelsDir?: string | null }[] = [];
  deleteModelCalls: { path: string; modelsDir?: string | null }[] = [];
  inputDevices: string[] = ["Built-in Microphone", "USB headset"];

  private captureHandlers: ((event: VoxEvent) => void)[] = [];
  private errorHandlers = new Set<(event: VoxErrorEvent) => void>();
  private initResolvers: (() => void)[] = [];
  private startResolvers: (() => void)[] = [];
  private downloadResolvers: (() => void)[] = [];

  init(args: VoxInitArgs): Promise<VoxInitResult> {
    this.inits.push(args);
    this.operations.push("init");
    if (this.failInitWith !== null) return Promise.reject(this.failInitWith);
    if (this.deferInit) {
      return new Promise((resolve) =>
        this.initResolvers.push(() => resolve({ ...this.nextInit, modelPath: args.modelPath })),
      );
    }
    return Promise.resolve({ ...this.nextInit, modelPath: args.modelPath });
  }
  start(args: VoxStartArgs, onEvent: (event: VoxEvent) => void): Promise<string> {
    this.starts.push(args);
    this.operations.push("start");
    this.captureHandlers.push(onEvent);
    if (this.failStartWith !== null) return Promise.reject(this.failStartWith);
    if (this.autoCaptureState) onEvent({ type: "state", state: "capturing" });
    if (this.deferStart) {
      return new Promise((resolve) => this.startResolvers.push(() => resolve(this.nextUtteranceId)));
    }
    return Promise.resolve(this.nextUtteranceId);
  }
  stop(): Promise<VoxStopResult> {
    this.stops++;
    this.operations.push("stop");
    if (this.failStopWith !== null) return Promise.reject(this.failStopWith);
    return Promise.resolve(this.nextStop);
  }
  cancel(): Promise<void> {
    this.cancels++;
    this.operations.push("cancel");
    if (this.failCancelWith !== null) return Promise.reject(this.failCancelWith);
    return Promise.resolve();
  }
  teardown(): Promise<void> {
    this.teardowns++;
    this.operations.push("teardown");
    if (this.failTeardownWith !== null) return Promise.reject(this.failTeardownWith);
    return Promise.resolve();
  }
  downloadModel(
    args: VoxDownloadArgs,
    onProgress: (progress: VoxDownloadProgress) => void,
  ): Promise<VoxDownloadResult> {
    this.downloads.push(args);
    this.operations.push("download");
    for (const progress of this.downloadProgress) onProgress(progress);
    if (this.failDownloadWith !== null) return Promise.reject(this.failDownloadWith);
    if (this.deferDownload) {
      return new Promise((resolve) => this.downloadResolvers.push(() => resolve(this.nextDownload)));
    }
    return Promise.resolve(this.nextDownload);
  }
  onError(handler: (event: VoxErrorEvent) => void): Promise<Unlisten> {
    this.errorHandlers.add(handler);
    return Promise.resolve(() => this.errorHandlers.delete(handler));
  }
  modelPath(fileName: string, modelsDir?: string | null): Promise<string> {
    this.modelPathCalls.push({ fileName, modelsDir });
    const root = modelsDir ?? "/app/models";
    return Promise.resolve(this.modelPaths.get(fileName) ?? `${root}/${fileName}`);
  }
  deleteModel(path: string, modelsDir?: string | null): Promise<void> {
    this.deletedModels.push(path);
    this.deleteModelCalls.push({ path, modelsDir });
    this.operations.push("delete-model");
    if (this.failDeleteModelWith !== null) return Promise.reject(this.failDeleteModelWith);
    return Promise.resolve();
  }
  listInputDevices(): Promise<string[]> {
    if (this.failListInputDevicesWith !== null) return Promise.reject(this.failListInputDevicesWith);
    return Promise.resolve(this.inputDevices);
  }

  emitCapture(event: VoxEvent) {
    this.captureHandlers.at(-1)?.(event);
  }
  emitCaptureForStart(index: number, event: VoxEvent) {
    this.captureHandlers[index]?.(event);
  }
  emitError(message: string) {
    for (const handler of this.errorHandlers) handler({ message });
  }
  resolveInit() {
    this.initResolvers.shift()?.();
  }
  resolveStart() {
    this.startResolvers.shift()?.();
  }
  resolveDownload() {
    this.downloadResolvers.shift()?.();
  }
}

export class MockStorage implements StorageIpc {
  doc: string | null = null;
  writes = 0;
  docs = new Map<string, string>();
  docWrites = 0;

  deferRead = false;
  private readResolvers: ((doc: string | null) => void)[] = [];

  read(): Promise<string | null> {
    if (!this.deferRead) return Promise.resolve(this.doc);
    return new Promise((resolve) => this.readResolvers.push(resolve));
  }
  write(contents: string): Promise<void> {
    this.doc = contents;
    this.writes++;
    return Promise.resolve();
  }
  readDoc(name: string): Promise<string | null> {
    return Promise.resolve(this.docs.get(name) ?? null);
  }
  writeDoc(name: string, contents: string): Promise<void> {
    this.docs.set(name, contents);
    this.docWrites++;
    return Promise.resolve();
  }
  deleteDoc(name: string): Promise<void> {
    this.docs.delete(name);
    return Promise.resolve();
  }
  resolveRead() {
    this.readResolvers.shift()?.(this.doc);
  }
}

export class MockAgentIpc implements AgentIpc {
  starts: AgentStartArgs[] = [];
  sends: AgentSendArgs[] = [];
  ends: AgentCancelArgs[] = [];
  cancels: AgentCancelArgs[] = [];
  failStartWith: unknown = null;
  liveRunIds: string[] = [];
  deferListLive = false;
  listLiveCalls = 0;

  private eventHandlers = new Set<(e: AgentEvent) => void>();
  private exitHandlers = new Set<(e: AgentExitEvent) => void>();
  private listLiveResolvers: (() => void)[] = [];

  start(args: AgentStartArgs): Promise<void> {
    this.starts.push(args);
    if (this.failStartWith !== null) return Promise.reject(this.failStartWith);
    return Promise.resolve();
  }
  send(args: AgentSendArgs): Promise<void> {
    this.sends.push(args);
    return Promise.resolve();
  }
  end(args: AgentCancelArgs): Promise<void> {
    this.ends.push(args);
    return Promise.resolve();
  }
  cancel(args: AgentCancelArgs): Promise<void> {
    this.cancels.push(args);
    return Promise.resolve();
  }
  listLive(): Promise<AgentLiveRun[]> {
    this.listLiveCalls++;
    const snapshot = this.liveRunIds.map((id) => ({ id }));
    if (!this.deferListLive) return Promise.resolve(snapshot);
    return new Promise((resolve) => this.listLiveResolvers.push(() => resolve(snapshot)));
  }
  async onEvent(handler: (e: AgentEvent) => void): Promise<Unlisten> {
    this.eventHandlers.add(handler);
    return () => this.eventHandlers.delete(handler);
  }
  async onExit(handler: (e: AgentExitEvent) => void): Promise<Unlisten> {
    this.exitHandlers.add(handler);
    return () => this.exitHandlers.delete(handler);
  }

  emit(id: string, line: string): void {
    for (const handler of this.eventHandlers) handler({ id, line });
  }
  emitLines(id: string, lines: readonly string[]): void {
    for (const line of lines) this.emit(id, line);
  }
  exit(id: string, code: number | null = 0, stderr = ""): void {
    for (const handler of this.exitHandlers) handler({ id, code, stderr });
  }
  resolveListLive() {
    this.listLiveResolvers.shift()?.();
  }
}

export class MockKodworkIpc implements KodworkIpc {
  begins: { taskId: string; root: string }[] = [];
  finishes: string[] = [];
  accepts: string[] = [];
  restores: string[] = [];
  reviews = new Map<string, KodworkNativeReview>();
  restoreError: string | null = null;

  begin(taskId: string, root: string): Promise<void> {
    this.begins.push({ taskId, root });
    return Promise.resolve();
  }
  finish(taskId: string): Promise<KodworkNativeReview> {
    this.finishes.push(taskId);
    return Promise.resolve(
      this.reviews.get(taskId) ?? {
        kind: "folder",
        files: [],
        fingerprint: "empty",
      },
    );
  }
  accept(taskId: string): Promise<void> {
    this.accepts.push(taskId);
    return Promise.resolve();
  }
  restore(taskId: string): Promise<void> {
    this.restores.push(taskId);
    return this.restoreError
      ? Promise.reject(new Error(this.restoreError))
      : Promise.resolve();
  }
}

export class MockPlatform implements PlatformIpc {
  nextPickedFolder: string | null = null;
  nextProjectSkill: ProjectSkillSourceBundle | null = null;
  dirs = new Set<string>();
  shell = "zsh";

  private dropHandlers = new Set<(drop: FileDropEvent) => void>();

  pickFolder(): Promise<string | null> {
    return Promise.resolve(this.nextPickedFolder);
  }
  pickProjectSkill(): Promise<ProjectSkillSourceBundle | null> {
    return Promise.resolve(this.nextProjectSkill);
  }
  async onFileDrop(handler: (drop: FileDropEvent) => void): Promise<Unlisten> {
    this.dropHandlers.add(handler);
    return () => this.dropHandlers.delete(handler);
  }
  isDir(path: string): Promise<boolean> {
    return Promise.resolve(this.dirs.has(path));
  }
  canonicalMap = new Map<string, string>();
  canonicalize(path: string): Promise<string> {
    return Promise.resolve(this.canonicalMap.get(path) ?? path);
  }
  shellName(): Promise<string> {
    return Promise.resolve(this.shell);
  }

  emitDrop(paths: string[], position = { x: 0, y: 0 }) {
    for (const h of this.dropHandlers) h({ paths, position });
  }
}

export class MockProvider implements ProviderIpc {
  versions = new Map<string, string | null>();
  detected: string[] = [];

  detect(bin: string): Promise<string | null> {
    this.detected.push(bin);
    return Promise.resolve(this.versions.get(bin) ?? null);
  }
}

export class MockForeground implements ForegroundIpc {
  names = new Map<string, string | null>();
  queries: string[] = [];

  foreground(id: string): Promise<string | null> {
    this.queries.push(id);
    return Promise.resolve(this.names.get(id) ?? null);
  }
}

export class MockFiles implements FilesIpc {
  tree = new Map<string, DirEntry[]>();
  fileReads = new Map<string, FileRead>();

  watchCalls: string[] = [];
  unwatchCalls = 0;
  currentRoot: string | null = null;
  private currentGeneration = 0;

  reads: string[] = [];
  writes: { path: string; contents: string }[] = [];
  failWriteWith: string | null = null;
  readFailPaths = new Set<string>();
  deferWrite = false;
  private writeResolvers: { resolve: () => void; reject: (e: unknown) => void }[] = [];
  deferRead = false;
  private readResolvers: (() => void)[] = [];

  private changedHandlers = new Set<(e: FsChangedEvent) => void>();

  listDir(path: string): Promise<DirEntry[]> {
    return Promise.resolve(this.tree.get(path) ?? []);
  }
  readFile(path: string): Promise<FileRead> {
    this.reads.push(path);
    if (this.readFailPaths.has(path)) {
      return Promise.reject(new Error(`stat ${path}: no such file`));
    }
    const result = this.fileReads.get(path) ?? { kind: "text", content: "" };
    if (!this.deferRead) return Promise.resolve(result);
    return new Promise((resolve) => this.readResolvers.push(() => resolve(result)));
  }
  resolveRead() {
    this.readResolvers.shift()?.();
  }
  writeFile(path: string, contents: string): Promise<void> {
    if (this.failWriteWith !== null && !this.deferWrite) {
      return Promise.reject(new Error(this.failWriteWith));
    }
    if (!this.deferWrite) {
      this.writes.push({ path, contents });
      this.fileReads.set(path, { kind: "text", content: contents });
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      this.writeResolvers.push({
        resolve: () => {
          this.writes.push({ path, contents });
          this.fileReads.set(path, { kind: "text", content: contents });
          resolve();
        },
        reject,
      });
    });
  }
  resolveWrite() {
    this.writeResolvers.shift()?.resolve();
  }
  rejectWrite(message = "write failed") {
    this.writeResolvers.shift()?.reject(new Error(message));
  }
  watch(root: string, generation: number): Promise<void> {
    this.watchCalls.push(root);
    if (generation >= this.currentGeneration) {
      this.currentGeneration = generation;
      this.currentRoot = root;
    }
    return Promise.resolve();
  }
  unwatch(generation: number): Promise<void> {
    this.unwatchCalls++;
    if (generation >= this.currentGeneration) {
      this.currentGeneration = generation;
      this.currentRoot = null;
    }
    return Promise.resolve();
  }
  async onChanged(handler: (e: FsChangedEvent) => void): Promise<Unlisten> {
    this.changedHandlers.add(handler);
    return () => this.changedHandlers.delete(handler);
  }

  emitChanged(paths: string[]) {
    for (const h of this.changedHandlers) h({ paths });
  }

  createFileCalls: { root: string; path: string }[] = [];
  createDirCalls: { root: string; path: string }[] = [];
  renameCalls: { root: string; from: string; to: string }[] = [];
  trashCalls: { root: string; path: string }[] = [];
  revealCalls: { root: string; path: string }[] = [];
  failCreateFileWith: string | null = null;
  failCreateDirWith: string | null = null;
  failRenameWith: string | null = null;
  failTrashWith: string | null = null;
  failRevealWith: string | null = null;
  deferRename = false;
  deferTrash = false;
  private renameResolvers: (() => void)[] = [];
  private trashResolvers: (() => void)[] = [];

  private addEntry(entry: DirEntry) {
    const parent = parentOf(entry.path);
    const list = this.tree.get(parent) ?? [];
    const next = list.filter((e) => e.path !== entry.path);
    next.push(entry);
    next.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    });
    this.tree.set(parent, next);
  }
  private removeEntry(path: string) {
    const parent = parentOf(path);
    const list = this.tree.get(parent);
    if (list) this.tree.set(parent, list.filter((e) => e.path !== path));
    this.tree.delete(path);
    this.fileReads.delete(path);
    this.readFailPaths.add(path);
  }

  createFile(root: string, path: string): Promise<void> {
    this.createFileCalls.push({ root, path });
    if (this.failCreateFileWith !== null)
      return Promise.reject(new Error(this.failCreateFileWith));
    this.addEntry({ name: baseName(path), path, isDir: false });
    this.fileReads.set(path, { kind: "text", content: "" });
    return Promise.resolve();
  }
  createDir(root: string, path: string): Promise<void> {
    this.createDirCalls.push({ root, path });
    if (this.failCreateDirWith !== null)
      return Promise.reject(new Error(this.failCreateDirWith));
    this.addEntry({ name: baseName(path), path, isDir: true });
    if (!this.tree.has(path)) this.tree.set(path, []);
    return Promise.resolve();
  }
  rename(root: string, from: string, to: string): Promise<void> {
    this.renameCalls.push({ root, from, to });
    if (this.failRenameWith !== null)
      return Promise.reject(new Error(this.failRenameWith));
    const wasDir = (this.tree.get(parentOf(from)) ?? []).find((e) => e.path === from)?.isDir
      ?? this.tree.has(from);
    const content = this.fileReads.get(from);
    this.removeEntry(from);
    this.addEntry({ name: baseName(to), path: to, isDir: !!wasDir });
    if (content) this.fileReads.set(to, content);
    if (wasDir) this.tree.set(to, this.tree.get(to) ?? []);
    if (!this.deferRename) return Promise.resolve();
    return new Promise((resolve) => this.renameResolvers.push(resolve));
  }
  resolveRename() {
    this.renameResolvers.shift()?.();
  }
  trash(root: string, path: string): Promise<void> {
    this.trashCalls.push({ root, path });
    if (this.failTrashWith !== null) return Promise.reject(new Error(this.failTrashWith));
    this.removeEntry(path);
    if (!this.deferTrash) return Promise.resolve();
    return new Promise((resolve) => this.trashResolvers.push(resolve));
  }
  resolveTrash() {
    this.trashResolvers.shift()?.();
  }
  reveal(root: string, path: string): Promise<void> {
    this.revealCalls.push({ root, path });
    if (this.failRevealWith !== null) return Promise.reject(new Error(this.failRevealWith));
    return Promise.resolve();
  }
}

export class MockGit implements GitIpc {
  responses = new Map<string, GitOutput | Error>();
  calls: string[][] = [];

  private lookup(args: string[]): GitOutput | Error | undefined {
    for (let take = args.length; take >= 1; take--) {
      const hit = this.responses.get(args.slice(0, take).join(" "));
      if (hit !== undefined) return hit;
    }
    return undefined;
  }

  run(_projectRoot: string, args: string[]): Promise<GitOutput> {
    this.calls.push(args);
    const response = this.lookup(args);
    if (response instanceof Error) return Promise.reject(response);
    return Promise.resolve(response ?? { stdout: "", stderr: "" });
  }
}

export class MockConfig implements ConfigIpc {
  scans = new Map<string, ConfigScan>();
  reads = new Map<string, FileRead>();
  readFailPaths = new Set<string>();

  scanQueries: { root: string; projectRoot: string }[] = [];
  readQueries: { path: string; projectRoot: string }[] = [];
  envQueries = 0;

  renameCalls: { path: string; newPath: string; projectRoot: string }[] = [];
  writeCalls: { path: string; contents: string; expectedHash: string; projectRoot: string }[] = [];
  removeFileCalls: { path: string; expectedHash: string; projectRoot: string }[] = [];
  backupCalls: { path: string; projectRoot: string }[] = [];
  restoreCalls: { path: string; backupPath: string; projectRoot: string }[] = [];
  failRenameWith: string | null = null;
  failConfigWriteWith: string | null = null;
  failBackupWith: string | null = null;
  failRestoreWith: string | null = null;
  kodSkillsBundle: KodSkillsPackBundle | null = null;
  dirSnapshots = new Map<string, ConfigDirSnapshot>();
  externalSkillSnapshots = new Map<string, ConfigFileHash[]>();
  installDirCalls: {
    path: string;
    files: ConfigInstallFile[];
    expectedFiles: ConfigFileHash[] | null;
    projectRoot: string;
  }[] = [];
  removeDirCalls: {
    path: string;
    expectedFiles: ConfigFileHash[];
    projectRoot: string;
    keepBackup: boolean;
  }[] = [];
  restoreDirCalls: {
    path: string;
    backupPath: string;
    expectedFiles: ConfigFileHash[] | null;
    projectRoot: string;
  }[] = [];
  deferConfigRename = false;
  private configRenameResolvers: (() => void)[] = [];

  envResult: ConfigEnv = {
    home: "/Users/keith",
    platform: "mac",
    appDataRoaming: null,
    appDataLocal: null,
  };

  scan(root: string, projectRoot: string): Promise<ConfigScan> {
    this.scanQueries.push({ root, projectRoot });
    return Promise.resolve(this.scans.get(root) ?? { status: "missing", root });
  }
  read(path: string, projectRoot: string): Promise<FileRead> {
    this.readQueries.push({ path, projectRoot });
    if (this.readFailPaths.has(path) || !this.reads.has(path)) {
      return Promise.reject(new Error(`config_read ${path}: no such file`));
    }
    return Promise.resolve(this.reads.get(path)!);
  }
  readOptionalText(path: string, projectRoot: string): Promise<string | null> {
    this.readQueries.push({ path, projectRoot });
    if (this.readFailPaths.has(path)) {
      return Promise.reject(new Error("config artifact is unreadable"));
    }
    const read = this.reads.get(path);
    if (!read) return Promise.resolve(null);
    return read.kind === "text"
      ? Promise.resolve(read.content)
      : Promise.reject(new Error("config artifact is not text"));
  }
  baselineText(path: string, expectedHash: string, _projectRoot: string): Promise<string> {
    for (const [candidate, read] of this.reads) {
      if (!candidate.startsWith(`${path}.kodade-bak`) || read.kind !== "text") continue;
      const actual = bytesToHex(sha256(utf8ToBytes(read.content)));
      if (actual === expectedHash) return Promise.resolve(read.content);
    }
    return Promise.reject(new Error("the onboarding baseline backup is unavailable"));
  }
  env(): Promise<ConfigEnv> {
    this.envQueries++;
    return Promise.resolve(this.envResult);
  }

  async rename(path: string, newPath: string, projectRoot: string): Promise<void> {
    this.renameCalls.push({ path, newPath, projectRoot });
    if (this.failRenameWith !== null) throw new Error(this.failRenameWith);
    this.applyRename(path, newPath);
    if (this.deferConfigRename) {
      await new Promise<void>((resolve) => this.configRenameResolvers.push(resolve));
    }
  }
  resolveRename() {
    this.configRenameResolvers.shift()?.();
  }

  write(path: string, contents: string, expectedHash: string, projectRoot: string): Promise<string> {
    this.writeCalls.push({ path, contents, expectedHash, projectRoot });
    if (this.failConfigWriteWith !== null) {
      return Promise.reject(new Error(this.failConfigWriteWith));
    }
    const hadFile = this.reads.has(path);
    const backup = hadFile ? `${path}.kodade-bak-mock` : "";
    if (hadFile) this.reads.set(backup, this.reads.get(path)!);
    this.reads.set(path, { kind: "text", content: contents });
    return Promise.resolve(backup);
  }
  removeFile(path: string, expectedHash: string, projectRoot: string): Promise<void> {
    this.removeFileCalls.push({ path, expectedHash, projectRoot });
    const current = this.reads.get(path);
    if (!current || current.kind !== "text") {
      return Promise.reject(new Error("config file is unavailable"));
    }
    const actual = bytesToHex(sha256(utf8ToBytes(current.content)));
    if (actual !== expectedHash) return Promise.reject(new Error("config changed since apply"));
    this.reads.delete(path);
    return Promise.resolve();
  }
  backup(path: string, projectRoot: string): Promise<string> {
    this.backupCalls.push({ path, projectRoot });
    if (this.failBackupWith !== null) return Promise.reject(new Error(this.failBackupWith));
    const backup = `${path}.kodade-bak-mock`;
    const current = this.reads.get(path);
    if (current) this.reads.set(backup, current);
    return Promise.resolve(backup);
  }
  restore(path: string, backupPath: string, projectRoot: string): Promise<void> {
    this.restoreCalls.push({ path, backupPath, projectRoot });
    if (this.failRestoreWith !== null) return Promise.reject(new Error(this.failRestoreWith));
    const backup = this.reads.get(backupPath);
    if (backup) this.reads.set(path, backup);
    return Promise.resolve();
  }

  kodSkillsPackRead(): Promise<KodSkillsPackBundle> {
    return this.kodSkillsBundle
      ? Promise.resolve(this.kodSkillsBundle)
      : Promise.reject(new Error("KödSkills pack is not scripted"));
  }

  dirSnapshot(path: string, _projectRoot: string): Promise<ConfigDirSnapshot> {
    return Promise.resolve(this.dirSnapshots.get(path) ?? { status: "missing", path });
  }

  externalSkillSnapshot(path: string, _projectRoot: string): Promise<ConfigFileHash[]> {
    const snapshot = this.externalSkillSnapshots.get(path);
    return snapshot
      ? Promise.resolve(snapshot)
      : Promise.reject(new Error("external skill is unavailable"));
  }

  installDir(
    path: string,
    files: ConfigInstallFile[],
    expectedFiles: ConfigFileHash[] | null,
    projectRoot: string,
  ): Promise<string> {
    this.installDirCalls.push({ path, files, expectedFiles, projectRoot });
    const backupPath = expectedFiles ? `${path}.kodade-bak-mock` : "";
    if (expectedFiles) {
      this.dirSnapshots.set(backupPath, { status: "snapshot", path: backupPath, files: expectedFiles });
    }
    this.dirSnapshots.set(path, {
      status: "snapshot",
      path,
      files: files.map(({ path: filePath, sha256 }) => ({ path: filePath, sha256 })),
    });
    return Promise.resolve(backupPath);
  }

  removeDir(
    path: string,
    expectedFiles: ConfigFileHash[],
    projectRoot: string,
    keepBackup: boolean,
  ): Promise<string> {
    this.removeDirCalls.push({ path, expectedFiles, projectRoot, keepBackup });
    const backupPath = keepBackup ? `${path}.kodade-bak-mock` : "";
    if (keepBackup) {
      this.dirSnapshots.set(backupPath, { status: "snapshot", path: backupPath, files: expectedFiles });
    }
    this.dirSnapshots.set(path, { status: "missing", path });
    return Promise.resolve(backupPath);
  }

  restoreDir(
    path: string,
    backupPath: string,
    expectedFiles: ConfigFileHash[] | null,
    projectRoot: string,
  ): Promise<void> {
    this.restoreDirCalls.push({ path, backupPath, expectedFiles, projectRoot });
    const backup = this.dirSnapshots.get(backupPath);
    if (backup?.status === "snapshot") {
      this.dirSnapshots.set(path, { status: "snapshot", path, files: backup.files });
    }
    return Promise.resolve();
  }

  private applyRename(from: string, to: string) {
    if (this.reads.has(from)) {
      this.reads.set(to, this.reads.get(from)!);
      this.reads.delete(from);
    }
    if (this.readFailPaths.has(from)) {
      this.readFailPaths.delete(from);
      this.readFailPaths.add(to);
    }
    const dir = nativeDirname(from);
    if (!dir) return;
    const scan = this.scans.get(dir);
    if (scan && scan.status === "listing") {
      for (const entry of scan.entries) {
        if (entry.path === from) {
          entry.path = to;
          entry.name = nativeBasename(to);
        }
      }
    }
  }
}

export class MockSsh implements SshIpc {
  detectResult: SshDetectResult | null = { path: "/usr/bin/ssh", version: "OpenSSH_9.6" };
  detectFailure = "ssh: not found";

  configs = new Map<string | undefined, string>();
  readFailPaths = new Set<string | undefined>();
  dirs = new Map<string | undefined, string[]>();
  listFailPaths = new Set<string | undefined>();

  readQueries: (string | undefined)[] = [];
  listQueries: (string | undefined)[] = [];
  detectQueries = 0;

  execCalls: { host: string; argv: string[]; timeoutMs: number }[] = [];
  execScript = new Map<string, SshExecResult | "reject">();
  execRejectReason = "ssh_exec timed out";
  execLatencyMs = 0;

  async exec(host: string, argv: string[], timeoutMs: number): Promise<SshExecResult> {
    this.execCalls.push({ host, argv, timeoutMs });
    if (this.execLatencyMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.execLatencyMs));
    }
    const joined = argv.join(" ");
    for (const [needle, outcome] of this.execScript) {
      if (joined.includes(needle)) {
        if (outcome === "reject") throw new Error(this.execRejectReason);
        return outcome;
      }
    }
    return { status: 127, stdout: "", stderr: "", truncated: false };
  }

  detect(): Promise<SshDetectResult> {
    this.detectQueries++;
    if (!this.detectResult) return Promise.reject(new Error(this.detectFailure));
    return Promise.resolve(this.detectResult);
  }

  readConfig(path?: string): Promise<string | null> {
    this.readQueries.push(path);
    if (this.readFailPaths.has(path)) {
      return Promise.reject(new Error(`ssh_config_read ${path ?? "~/.ssh/config"}: rejected`));
    }
    return Promise.resolve(this.configs.get(path) ?? null);
  }

  listDir(path?: string): Promise<string[] | null> {
    this.listQueries.push(path);
    if (this.listFailPaths.has(path)) {
      return Promise.reject(new Error(`ssh_list_dir ${path ?? "~/.ssh"}: rejected`));
    }
    return Promise.resolve(this.dirs.get(path) ?? null);
  }
}

function parentOf(path: string): string {
  return nativeDirname(path) ?? path;
}
function baseName(path: string): string {
  return nativeBasename(path);
}
