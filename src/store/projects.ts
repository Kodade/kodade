import { createStore } from "zustand/vanilla";
import type { WorkspaceActivityFact } from "../activity/adapters";
import type { ForegroundIpc, StorageIpc } from "../ipc/contract";
import type { RemoteTarget } from "../ssh/model";
import {
  isRemoteSessionName,
  parseRemoteTarget,
  remoteProjectId,
  remoteSessionBase,
  remoteTargetForProjectId,
  remoteTargetKey,
} from "../ssh/model";
import { buildSshProjectLaunch } from "../ssh/command";
import {
  isProjectColorId,
  normalizeProjectColorId,
} from "../projects/colors";
import { chatProviderIds } from "../agents/registry";
import { normalizeAmbientOverride } from "../harness/ambient";
import {
  defaultShellLayout,
  isShellLayout,
  migrateShellLayout,
  type ShellLayout,
} from "../components/shell/shell-layout";
import {
  DEFAULT_VOICE_PREFERENCES,
  normalizeVoicePreferences,
  type VoicePreferences,
} from "../voice/models";
import {
  DEFAULT_LOCAL_MODEL_PREFERENCES,
  normalizeLocalModelPreferences,
  type LocalModelPreferences,
} from "../local/models";
import {
  nativeBasename,
  nativeEquals,
  normalizeNativeAbsolutePath,
} from "../platform/native-path";

export type Project = {
  id: string;
  name: string;
  path: string;
  color?: string;
};
export type SessionKind = "pty" | "chat" | "work";

export type SessionMeta = {
  id: string;
  projectId: string;
  kind?: SessionKind;
  workspaceId?: string;
  name: string;
  exited?: boolean;
  nameLocked?: boolean;
  autoName?: string;
  remote?: boolean;
};

export function sessionDisplayName(s: SessionMeta): string {
  if (s.nameLocked) return s.name;
  return s.autoName ?? s.name;
}

export function isChatSession(s: SessionMeta): boolean {
  return s.kind === "chat";
}

export function isWorkSession(s: SessionMeta): boolean {
  return s.kind === "work";
}

function ownsNoPty(s: SessionMeta): boolean {
  return isChatSession(s) || isWorkSession(s);
}

export type PaneSizes = number[];
export type SidebarMode = "full" | "rail";

export type RegistryLike = {
  open(id: string, cwd: string): void | Promise<void>;
  ready?(id: string): Promise<void>;
  close(id: string): Promise<void>;
  paste?(id: string, data: string): void | Promise<void>;
  write(id: string, data: string): void | Promise<void>;
};

export type StoreDeps = {
  storage: StorageIpc;
  registry: RegistryLike;
  newId?: () => string;
  canonicalize?: (path: string) => Promise<string>;
  onProjectRemoved?: (path: string) => void;
  onSessionStarted?: (
    project: Project,
    session: SessionMeta,
    provider: string | null,
  ) => void;
  onSessionExited?: (project: Project, session: SessionMeta) => void;
  onSessionRemoved?: (session: SessionMeta) => void;
  foreground?: ForegroundIpc;
  onActivity?: (fact: WorkspaceActivityFact) => void;
  setInterval?: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  clearInterval?: (h: ReturnType<typeof setInterval>) => void;
  isHidden?: () => boolean;
  pollIntervalMs?: number;
  canUseRemote?: () => boolean;
  autoStartTerminal?: boolean;
};

export type PersistedSession = {
  id: string;
  name: string;
  workspaceId?: string;
  nameLocked?: boolean;
  remote?: boolean;
  kind?: SessionKind;
};

export const STORAGE_VERSION = 1;
export type MemoryAgentAccessPreference = {
  enabled: boolean;
  access: "read-only" | "read-write";
};

export const DEFAULT_MEMORY_AGENT_ACCESS: MemoryAgentAccessPreference = {
  enabled: false,
  access: "read-write",
};

export type PersistedDoc = {
  version: number;
  projects: Project[];
  activeProjectId: string | null;
  layout?: PaneSizes;
  layouts?: Record<string, PaneSizes>;
  theme?: string;
  chatProvider?: string;
  sidebarMode?: SidebarMode;
  filesCollapsed?: boolean;
  openTabs?: Record<string, string[]>;
  voice?: VoicePreferences;
  local?: LocalModelPreferences;
  memoryAgentAccess?: MemoryAgentAccessPreference;
  reviewChecks?: Record<string, Record<string, ReviewCheckEntry>>;
  voiceVocabulary?: Record<string, string[]>;
  remoteTargets?: RemoteTarget[];
  sessions?: Record<string, PersistedSession[]>;
  shell?: unknown;
  shellV2?: boolean;
  shellV1Fallback?: boolean;
  ambientPromptEnabled?: boolean;
  ambientPromptOverride?: string;
};

export type ReviewCheckEntry = { paths: string[]; updatedAt: number };

const MAX_REVIEW_SCOPES_PER_PROJECT = 20;

const MAX_VOICE_VOCABULARY_TERMS_PER_PROJECT = 200;
const MAX_VOICE_VOCABULARY_TERM_LENGTH = 200;

export type AddSessionOptions = {
  kind?: SessionKind;
  remoteCommand?: string;
  projectScopedTerminal?: boolean;
};

export type ProjectsState = {
  projects: Project[];
  sessions: SessionMeta[];
  activeProjectId: string | null;
  activeSessionByProject: Record<string, string>;
  layout: PaneSizes | undefined;
  shellLayout: ShellLayout;
  shellV2Enabled: boolean;
  theme: string;
  chatProvider: string;
  sidebarMode: SidebarMode;
  filesCollapsed: boolean;
  openTabs: Record<string, string[]>;
  voicePreferences: VoicePreferences;
  localModelPreferences: LocalModelPreferences;
  memoryAgentAccess: MemoryAgentAccessPreference;
  ambientPromptEnabled: boolean;
  ambientPromptOverride: string | null;
  reviewChecks: Record<string, Record<string, ReviewCheckEntry>>;
  voiceVocabulary: Record<string, string[]>;
  remoteTargets: RemoteTarget[];
  shellBase: string;
  expandedProjects: Record<string, boolean>;

  hydrate(): Promise<void>;
  flushPersistence(): Promise<void>;
  addProject(path: string): Promise<void>;
  removeProject(id: string): Promise<void>;
  setActiveProject(id: string): Promise<void>;
  addSession(
    projectId: string,
    base?: string,
    workspaceId?: string,
    options?: AddSessionOptions,
  ): string | null;
  addTerminal(projectId: string, workspaceId: string, base?: string): string | null;
  adoptTerminalGroup(
    projectId: string,
    terminalWorkspaceId: string,
    chatId: string,
  ): void;
  addChatThread(projectId: string, base: string): string | null;
  addWorkSession(projectId: string): string | null;
  launchInSession(command: string, base: string): Promise<void>;
  closeSession(id: string): Promise<void>;
  closeWorkspace(id: string): Promise<void>;
  setActiveSession(projectId: string, sessionId: string): void;
  activateSession(projectId: string, sessionId: string): Promise<void>;
  cycleSession(direction: 1 | -1): void;
  cycleProject(direction: 1 | -1): Promise<void>;
  setLayout(sizes: PaneSizes): void;
  setShellLayout(next: ShellLayout): void;
  setShellV2Enabled(enabled: boolean): void;
  setTheme(theme: string): void;
  setChatProvider(providerId: string): void;
  setSidebarMode(mode: SidebarMode): void;
  toggleSidebarMode(): void;
  setFilesCollapsed(collapsed: boolean): void;
  toggleFilesPanel(): void;
  setProjectColor(projectId: string, colorId: string | null): void;
  setOpenTabs(projectId: string, paths: string[]): void;
  setVoicePreferences(preferences: VoicePreferences): void;
  setLocalModelPreferences(preferences: LocalModelPreferences): void;
  setMemoryAgentAccess(preference: MemoryAgentAccessPreference): void;
  setAmbientPromptEnabled(enabled: boolean): void;
  setAmbientPromptOverride(text: string | null): void;
  setReviewChecks(projectRoot: string, scopeKey: string, paths: string[]): void;
  setVoiceVocabularyTerms(projectRoot: string, terms: string[]): void;
  pinRemoteTarget(target: RemoteTarget): void;
  unpinRemoteTarget(target: RemoteTarget): void;
  markSessionExited(id: string): void;
  setShellBase(name: string): void;
  renameSession(id: string, name: string): void;
  toggleProjectExpanded(projectId: string): void;
  startForegroundPolling(): void;
  stopForegroundPolling(): void;
  pollForeground(): Promise<void>;
};

function parseProject(p: unknown): Project | null {
  if (typeof p !== "object" || p === null) return null;
  const c = p as Record<string, unknown>;
  if (
    typeof c.id !== "string" ||
    typeof c.name !== "string" ||
    typeof c.path !== "string"
  ) {
    return null;
  }
  const color = normalizeProjectColorId(c.color);
  return color
    ? { id: c.id, name: c.name, path: c.path, color }
    : { id: c.id, name: c.name, path: c.path };
}

function normalizePath(path: string): string {
  return normalizeNativeAbsolutePath(path) || path;
}

function isPaneSizes(v: unknown): v is PaneSizes {
  if (!Array.isArray(v) || v.length !== 4) return false;
  if (!v.every((n) => typeof n === "number" && isFinite(n) && n >= 0))
    return false;
  const sum = v.reduce((a, b) => a + b, 0);
  return sum >= 90 && sum <= 110;
}

function sameShellLayout(a: ShellLayout, b: ShellLayout): boolean {
  return (
    a.version === b.version &&
    a.activeTab === b.activeTab &&
    a.sidebarPct === b.sidebarPct &&
    a.code.mode === b.code.mode &&
    a.code.chatPct === b.code.chatPct &&
    a.code.expanded === b.code.expanded &&
    a.editor.filesPct === b.editor.filesPct &&
    a.editor.panels.github === b.editor.panels.github &&
    a.editor.panels.review === b.editor.panels.review
  );
}

function isOpenTabs(v: unknown): v is string[] {
  return (
    Array.isArray(v) && v.every((p) => typeof p === "string" && p.length > 0)
  );
}

function isSidebarMode(v: unknown): v is SidebarMode {
  return v === "full" || v === "rail";
}

function normalizeMemoryAgentAccess(
  value: unknown,
): MemoryAgentAccessPreference {
  if (!value || typeof value !== "object") {
    return DEFAULT_MEMORY_AGENT_ACCESS;
  }
  const candidate = value as Partial<MemoryAgentAccessPreference>;
  return {
    enabled: candidate.enabled === true,
    access: candidate.access === "read-only" ? "read-only" : "read-write",
  };
}

export const DEFAULT_CHAT_PROVIDER = "claude";

function isChatProvider(v: unknown): v is string {
  return typeof v === "string" && chatProviderIds().includes(v);
}

function sameVoicePreferences(
  a: VoicePreferences,
  b: VoicePreferences,
): boolean {
  return (
    a.modelId === b.modelId &&
    a.reviewBeforeInsert === b.reviewBeforeInsert &&
    a.reviewBeforeInsertConfigured === b.reviewBeforeInsertConfigured &&
    a.commandAutoConfirm === b.commandAutoConfirm &&
    a.pushToTalkCombo === b.pushToTalkCombo &&
    a.pushToTalkCommandCombo === b.pushToTalkCommandCombo &&
    a.installedModelIds.length === b.installedModelIds.length &&
    a.installedModelIds.every((id, index) => id === b.installedModelIds[index])
  );
}

function sameLocalModelPreferences(
  a: LocalModelPreferences,
  b: LocalModelPreferences,
): boolean {
  return (
    a.contextLength === b.contextLength &&
    a.downloadedModelIds.length === b.downloadedModelIds.length &&
    a.downloadedModelIds.every(
      (id, index) => id === b.downloadedModelIds[index],
    ) &&
    a.customModels.length === b.customModels.length &&
    a.customModels.every((model, index) => {
      const other = b.customModels[index];
      return (
        other?.id === model.id &&
        other.path === model.path &&
        other.label === model.label &&
        other.format === model.format
      );
    }) &&
    a.savedEndpoints.length === b.savedEndpoints.length &&
    a.savedEndpoints.every((endpoint, index) => {
      const other = b.savedEndpoints[index];
      return (
        other?.id === endpoint.id &&
        other.label === endpoint.label &&
        other.baseURL === endpoint.baseURL &&
        other.notes === endpoint.notes
      );
    })
  );
}

function isReviewCheckEntry(v: unknown): v is ReviewCheckEntry {
  if (typeof v !== "object" || v === null) return false;
  const c = v as Record<string, unknown>;
  return (
    isOpenTabs(c.paths) &&
    typeof c.updatedAt === "number" &&
    isFinite(c.updatedAt)
  );
}

function isReviewChecksMap(v: unknown): v is Record<string, ReviewCheckEntry> {
  return typeof v === "object" && v !== null;
}

function capReviewScopes(
  scopes: Record<string, ReviewCheckEntry>,
): Record<string, ReviewCheckEntry> {
  const entries = Object.entries(scopes);
  if (entries.length <= MAX_REVIEW_SCOPES_PER_PROJECT) return scopes;
  const indexed = entries.map((entry, index) => ({ entry, index }));
  indexed.sort(
    (a, b) => b.entry[1].updatedAt - a.entry[1].updatedAt || b.index - a.index,
  );
  return Object.fromEntries(
    indexed.slice(0, MAX_REVIEW_SCOPES_PER_PROJECT).map((x) => x.entry),
  );
}

function capVoiceVocabularyTerms(terms: string[]): string[] {
  return terms
    .map((term) => term.slice(0, MAX_VOICE_VOCABULARY_TERM_LENGTH))
    .slice(0, MAX_VOICE_VOCABULARY_TERMS_PER_PROJECT);
}

function parseSessions(v: unknown): PersistedSession[] | null {
  if (!Array.isArray(v)) return null;
  const out: PersistedSession[] = [];
  for (const e of v) {
    if (typeof e !== "object" || e === null) continue;
    const c = e as Record<string, unknown>;
    if (typeof c.id !== "string" || !c.id) continue;
    if (typeof c.name !== "string" || !c.name) continue;
    const entry: PersistedSession = { id: c.id, name: c.name };
    if (typeof c.workspaceId === "string" && c.workspaceId) {
      entry.workspaceId = c.workspaceId;
    }
    if (c.nameLocked === true) entry.nameLocked = true;
    if (c.remote === true || isRemoteSessionName(c.name)) entry.remote = true;
    if (c.kind === "chat" || c.kind === "work") entry.kind = c.kind;
    out.push(entry);
  }
  if (out.length === 0) return null;
  const ids = new Set(out.map((entry) => entry.id));
  return out.map((entry) =>
    entry.workspaceId &&
    entry.workspaceId !== entry.id &&
    ids.has(entry.workspaceId)
      ? entry
      : { ...entry, workspaceId: undefined },
  );
}

function toPersistedSession(s: SessionMeta): PersistedSession {
  const out: PersistedSession = { id: s.id, name: s.name };
  if (s.workspaceId) out.workspaceId = s.workspaceId;
  if (s.nameLocked) out.nameLocked = true;
  if (s.remote) out.remote = true;
  if (s.kind === "chat" || s.kind === "work") out.kind = s.kind;
  return out;
}

const LAYOUT_PERSIST_DEBOUNCE_MS = 500;

const FOREGROUND_POLL_MS = 2000;

const SHELL_NAMES = new Set([
  "zsh",
  "bash",
  "fish",
  "sh",
  "-zsh",
  "-bash",
  "-fish",
]);

export function createProjectsStore(deps: StoreDeps) {
  const newId = deps.newId ?? (() => crypto.randomUUID());
  const canonicalize =
    deps.canonicalize ?? ((path: string) => Promise.resolve(path));
  const setTimer = deps.setInterval ?? ((fn, ms) => setInterval(fn, ms));
  const clearTimer = deps.clearInterval ?? ((h) => clearInterval(h));
  const isHidden =
    deps.isHidden ??
    (() => (typeof document !== "undefined" ? document.hidden : false));
  const pollIntervalMs = deps.pollIntervalMs ?? FOREGROUND_POLL_MS;
  const canUseRemote = deps.canUseRemote ?? (() => true);

  let hydration: Promise<void> | null = null;
  let resolveHydrationGate!: () => void;
  const hydrationGate = new Promise<void>((resolve) => {
    resolveHydrationGate = resolve;
  });
  const hydrationSettled = () => hydrationGate;

  return createStore<ProjectsState>((set, get) => {
    let writeChain: Promise<void> = Promise.resolve();

    let shellLayoutPersisted = false;

    let shellChoiceMadeThisSession = false;

    const pendingSessions = new Map<string, PersistedSession[]>();

    const persist = (): Promise<void> => {
      const run = async () => {
        const {
          projects,
          sessions,
          activeProjectId,
          layout,
          theme,
          chatProvider,
          sidebarMode,
          filesCollapsed,
          openTabs,
          voicePreferences,
          localModelPreferences,
          memoryAgentAccess,
          ambientPromptEnabled,
          ambientPromptOverride,
          reviewChecks,
          voiceVocabulary,
          remoteTargets,
          shellLayout,
          shellV2Enabled,
        } = get();
        const sessionsDoc: Record<string, PersistedSession[]> = {};
        const projectIds = [
          ...projects.map((project) => project.id),
          ...remoteTargets.map(remoteProjectId),
        ];
        for (const projectId of projectIds) {
          const saved =
            pendingSessions.get(projectId) ??
            sessions
              .filter((s) => s.projectId === projectId && !s.exited)
              .map(toPersistedSession);
          if (saved.length > 0) sessionsDoc[projectId] = saved;
        }
        const doc: PersistedDoc = {
          version: STORAGE_VERSION,
          projects,
          activeProjectId,
          layout,
          theme,
          chatProvider,
          sidebarMode,
          filesCollapsed,
          openTabs,
          voice: voicePreferences,
          local: localModelPreferences,
          memoryAgentAccess,
          ambientPromptEnabled,
          ...(ambientPromptOverride === null
            ? {}
            : { ambientPromptOverride }),
          reviewChecks,
          voiceVocabulary,
          remoteTargets,
          sessions: sessionsDoc,
          ...(shellLayoutPersisted ? { shell: shellLayout } : {}),
          shellV2: shellV2Enabled,
          shellV1Fallback: !shellV2Enabled,
        };
        try {
          await deps.storage.write(JSON.stringify(doc));
        } catch (err) {
          console.error("kodade: persist failed:", err);
        }
      };
      writeChain = writeChain.then(run);
      return writeChain;
    };

    let persistenceWork: Promise<void> = Promise.resolve();
    const persistAfterHydration = (): Promise<void> => {
      const work = (async () => {
        await hydrationSettled();
        await persist();
      })();
      persistenceWork = work;
      return work;
    };

    let pollHandle: ReturnType<typeof setInterval> | null = null;

    let pollSeq = 0;
    let latestPoll = 0;
    const lastForegroundBySession = new Map<string, string | null>();

    let persistTimer: ReturnType<typeof setTimeout> | null = null;
    const persistDebounced = () => {
      if (persistTimer) clearTimeout(persistTimer);
      persistTimer = setTimeout(() => {
        persistTimer = null;
        void persistAfterHydration();
      }, LAYOUT_PERSIST_DEBOUNCE_MS);
    };

    const flushPersistence = async () => {
      for (;;) {
        if (persistTimer) {
          clearTimeout(persistTimer);
          persistTimer = null;
          void persistAfterHydration();
        }
        const scheduled = persistenceWork;
        await scheduled;
        const writes = writeChain;
        await writes;
        if (
          !persistTimer &&
          scheduled === persistenceWork &&
          writes === writeChain
        ) {
          return;
        }
      }
    };

    const emitSelectedSessionActivity = (projectId: string) => {
      const { activeProjectId, activeSessionByProject } = get();
      if (activeProjectId !== projectId) return;
      const sessionId = activeSessionByProject[projectId];
      if (sessionId) {
        deps.onActivity?.({ type: "session-selected", projectId, sessionId });
      }
    };

    const reviveSessions = (
      project: Project,
      saved: PersistedSession[],
      cwd = project.path,
    ) => {
      const revived: SessionMeta[] = saved.map((meta) => ({
        id: meta.id,
        projectId: project.id,
        ...(meta.workspaceId ? { workspaceId: meta.workspaceId } : {}),
        name: meta.name,
        ...(meta.nameLocked ? { nameLocked: true } : {}),
        ...(meta.remote ? { remote: true } : {}),
        ...(meta.kind === "chat" || meta.kind === "work"
          ? { kind: meta.kind }
          : {}),
      }));
      const selected =
        [...revived].reverse().find((session) => isChatSession(session)) ?? revived.at(-1)!;
      set((s) => ({
        sessions: [...s.sessions, ...revived],
        activeSessionByProject: {
          ...s.activeSessionByProject,
          [project.id]: selected.id,
        },
      }));
      for (const session of revived) {
        deps.onActivity?.({
          type: "session-created",
          projectId: project.id,
          sessionId: session.id,
          name: session.name,
        });
      }
      emitSelectedSessionActivity(project.id);
      for (const session of revived) {
        if (ownsNoPty(session)) continue;
        const ready = deps.registry.open(session.id, cwd);
        if (ready) void ready.catch(() => undefined);
        deps.onSessionStarted?.(project, session, null);
      }
    };

    const ensureSession = (projectId: string): boolean => {
      const hasExisting = get().sessions.some((s) => s.projectId === projectId);
      const pending = pendingSessions.get(projectId);
      pendingSessions.delete(projectId);
      const project = get().projects.find((p) => p.id === projectId);
      const remoteTarget = remoteTargetForProjectId(
        get().remoteTargets,
        projectId,
      );
      const revivable = pending?.filter((session) =>
        deps.autoStartTerminal === false
          ? session.kind === "chat" || session.kind === "work"
          : !session.remote ||
            session.kind === "chat" ||
            session.kind === "work",
      );
      if (revivable && revivable.length > 0 && (project || remoteTarget)) {
        reviveSessions(
          project ?? {
            id: projectId,
            name: remoteTarget!.path.split("/").filter(Boolean).at(-1) ?? remoteTarget!.host,
            path: remoteTarget!.path,
          },
          revivable,
          remoteTarget ? "" : project!.path,
        );
        return true;
      }
      if (hasExisting) return false;
      if (remoteTarget || deps.autoStartTerminal === false) return false;
      get().addSession(projectId);
      return true;
    };

    const selectableSessionId = (
      projectId: string,
      requestedId: string,
    ): string | null => {
      const state = get();
      const requested = state.sessions.find(
        (session) =>
          session.id === requestedId && session.projectId === projectId,
      );
      if (!requested) return null;
      if (
        deps.autoStartTerminal !== false ||
        remoteTargetForProjectId(state.remoteTargets, projectId) ||
        isChatSession(requested)
      ) {
        return requested.id;
      }
      if (!requested.workspaceId)
        return ownsNoPty(requested) ? null : requested.id;
      const owner = state.sessions.find(
        (session) =>
          session.projectId === projectId &&
          session.id === requested.workspaceId,
      );
      if (!owner) return null;
      return ownsNoPty(owner) ? owner.id : requested.id;
    };

    return {
      projects: [],
      sessions: [],
      activeProjectId: null,
      activeSessionByProject: {},
      layout: undefined,
      shellLayout: defaultShellLayout(),
      shellV2Enabled: true,
      theme: "system",
      chatProvider: DEFAULT_CHAT_PROVIDER,
      sidebarMode: "full",
      filesCollapsed: false,
      openTabs: {},
      voicePreferences: DEFAULT_VOICE_PREFERENCES,
      localModelPreferences: DEFAULT_LOCAL_MODEL_PREFERENCES,
      memoryAgentAccess: DEFAULT_MEMORY_AGENT_ACCESS,
      ambientPromptEnabled: true,
      ambientPromptOverride: null,
      reviewChecks: {},
      voiceVocabulary: {},
      remoteTargets: [],
      shellBase: "zsh",
      expandedProjects: {},

      hydrate() {
        if (hydration) return hydration;
        hydration = (async () => {
          try {
            let doc: PersistedDoc | null = null;
            try {
              const raw = await deps.storage.read();
              if (raw) doc = JSON.parse(raw) as PersistedDoc;
            } catch (err) {
              console.error("kodade: hydrate failed, starting fresh:", err);
            }
            if (
              !doc ||
              doc.version !== STORAGE_VERSION ||
              !Array.isArray(doc.projects)
            ) {
              return;
            }

            const persisted = doc.projects
              .map(parseProject)
              .filter((project): project is Project => project !== null);
            const skipped = doc.projects.length - persisted.length;
            if (skipped > 0) {
              console.error(
                `kodade: skipped ${skipped} invalid project entr(y/ies)`,
              );
            }
            const persistedLayouts: Record<string, PaneSizes> = {};
            if (doc.layouts && typeof doc.layouts === "object") {
              for (const p of persisted) {
                const sizes = doc.layouts[p.id];
                if (isPaneSizes(sizes)) persistedLayouts[p.id] = sizes;
              }
            }

            const persistedTabs: Record<string, string[]> = {};
            if (doc.openTabs && typeof doc.openTabs === "object") {
              for (const p of persisted) {
                const tabs = doc.openTabs[p.id];
                if (isOpenTabs(tabs)) persistedTabs[p.id] = tabs;
              }
            }

            const persistedReviewChecks: Record<
              string,
              Record<string, ReviewCheckEntry>
            > = {};
            if (doc.reviewChecks && typeof doc.reviewChecks === "object") {
              for (const p of persisted) {
                const scopes = doc.reviewChecks[p.path];
                if (!isReviewChecksMap(scopes)) continue;
                const cleaned: Record<string, ReviewCheckEntry> = {};
                for (const [key, entry] of Object.entries(scopes)) {
                  if (isReviewCheckEntry(entry)) cleaned[key] = entry;
                }
                if (Object.keys(cleaned).length > 0) {
                  persistedReviewChecks[p.path] = capReviewScopes(cleaned);
                }
              }
            }

            const persistedVoiceVocabulary: Record<string, string[]> = {};
            if (
              doc.voiceVocabulary &&
              typeof doc.voiceVocabulary === "object"
            ) {
              for (const p of persisted) {
                const terms = doc.voiceVocabulary[p.path];
                if (isOpenTabs(terms) && terms.length > 0) {
                  persistedVoiceVocabulary[p.path] =
                    capVoiceVocabularyTerms(terms);
                }
              }
            }

            const persistedRemoteTargets: RemoteTarget[] = [];
            if (Array.isArray(doc.remoteTargets)) {
              const seen = new Set<string>();
              for (const raw of doc.remoteTargets) {
                const target = parseRemoteTarget(raw);
                if (!target) continue;
                const key = remoteTargetKey(target);
                if (seen.has(key)) continue;
                seen.add(key);
                persistedRemoteTargets.push(target);
              }
            }
            if (doc.openTabs && typeof doc.openTabs === "object") {
              for (const target of persistedRemoteTargets) {
                const projectId = remoteProjectId(target);
                const tabs = doc.openTabs[projectId];
                if (isOpenTabs(tabs)) persistedTabs[projectId] = tabs;
              }
            }
            const activeFromDoc =
              typeof doc.activeProjectId === "string" &&
              (persisted.some((p) => p.id === doc.activeProjectId) ||
                (canUseRemote() &&
                  persistedRemoteTargets.some(
                    (target) => remoteProjectId(target) === doc.activeProjectId,
                  )))
                ? doc.activeProjectId
                : null;
            const persistedLayout = isPaneSizes(doc.layout)
              ? doc.layout
              : ((activeFromDoc ? persistedLayouts[activeFromDoc] : undefined) ??
                Object.values(persistedLayouts)[0]);

            let hadRuntimeProjects = false;
            set((s) => {
              hadRuntimeProjects = s.projects.length > 0;
              const projects = [
                ...persisted.filter(
                  (q) => !s.projects.some((p) => p.path === q.path),
                ),
                ...s.projects,
              ];
              const layout = s.layout ?? persistedLayout;
              const openTabs: Record<string, string[]> = {};
              for (const p of projects) {
                const twin = persisted.find((q) => q.path === p.path);
                const saved =
                  persistedTabs[p.id] ??
                  (twin ? persistedTabs[twin.id] : undefined);
                const chosen = s.openTabs[p.id] ?? saved;
                if (chosen) openTabs[p.id] = chosen;
              }
              for (const target of [
                ...s.remoteTargets,
                ...persistedRemoteTargets,
              ]) {
                const projectId = remoteProjectId(target);
                const chosen =
                  s.openTabs[projectId] ?? persistedTabs[projectId];
                if (chosen) openTabs[projectId] = chosen;
              }
              const reviewChecks: Record<
                string,
                Record<string, ReviewCheckEntry>
              > = {};
              for (const p of projects) {
                const chosen =
                  s.reviewChecks[p.path] ?? persistedReviewChecks[p.path];
                if (chosen) reviewChecks[p.path] = chosen;
              }
              const voiceVocabulary: Record<string, string[]> = {};
              for (const p of projects) {
                const chosen =
                  s.voiceVocabulary[p.path] ?? persistedVoiceVocabulary[p.path];
                if (chosen) voiceVocabulary[p.path] = chosen;
              }
              const docTheme =
                typeof doc.theme === "string" && doc.theme
                  ? doc.theme
                  : s.theme;
              const theme = s.theme !== "system" ? s.theme : docTheme;
              const docSidebarMode = isSidebarMode(doc.sidebarMode)
                ? doc.sidebarMode
                : s.sidebarMode;
              const sidebarMode =
                s.sidebarMode !== "full" ? s.sidebarMode : docSidebarMode;
              const filesCollapsed =
                s.filesCollapsed || doc.filesCollapsed === true;
              const docChatProvider = isChatProvider(doc.chatProvider)
                ? doc.chatProvider
                : s.chatProvider;
              const chatProvider =
                s.chatProvider !== DEFAULT_CHAT_PROVIDER
                  ? s.chatProvider
                  : docChatProvider;
              const docVoicePreferences = normalizeVoicePreferences(doc.voice);
              const voicePreferences =
                !sameVoicePreferences(s.voicePreferences, DEFAULT_VOICE_PREFERENCES)
                  ? s.voicePreferences
                  : docVoicePreferences;
              const docLocalModelPreferences = normalizeLocalModelPreferences(doc.local);
              const localModelPreferences =
                !sameLocalModelPreferences(
                  s.localModelPreferences,
                  DEFAULT_LOCAL_MODEL_PREFERENCES,
                )
                  ? s.localModelPreferences
                  : docLocalModelPreferences;
              const persistedMemoryAgentAccess =
                normalizeMemoryAgentAccess(doc.memoryAgentAccess);
              const memoryAgentAccess = s.memoryAgentAccess.enabled
                ? s.memoryAgentAccess
                : persistedMemoryAgentAccess;
              const docShellLayout = migrateShellLayout(doc.shell ?? doc.layout);
              if (doc.shell !== undefined) shellLayoutPersisted = true;
              const shellLayout = sameShellLayout(
                s.shellLayout,
                defaultShellLayout(),
              )
                ? docShellLayout
                : s.shellLayout;
              const shellV2Enabled = shellChoiceMadeThisSession
                ? s.shellV2Enabled
                : doc.shellV1Fallback !== true;
              const ambientPromptEnabled = !s.ambientPromptEnabled
                ? false
                : doc.ambientPromptEnabled !== false;
              const ambientPromptOverride =
                s.ambientPromptOverride ??
                normalizeAmbientOverride(doc.ambientPromptOverride);
              const activeProjectId = s.activeProjectId ?? activeFromDoc;
              const remoteSeen = new Set<string>();
              const remoteTargets: RemoteTarget[] = [];
              for (const target of [
                ...s.remoteTargets,
                ...persistedRemoteTargets,
              ]) {
                const key = remoteTargetKey(target);
                if (remoteSeen.has(key)) continue;
                remoteSeen.add(key);
                remoteTargets.push(target);
              }
              return {
                projects,
                activeProjectId,
                expandedProjects: activeProjectId
                  ? { ...s.expandedProjects, [activeProjectId]: true }
                  : s.expandedProjects,
                layout,
                theme,
                chatProvider,
                sidebarMode,
                filesCollapsed,
                openTabs,
                voicePreferences,
                localModelPreferences,
                memoryAgentAccess,
                ambientPromptEnabled,
                ambientPromptOverride,
                reviewChecks,
                voiceVocabulary,
                remoteTargets,
                shellLayout,
                shellV2Enabled,
              };
            });
            for (const project of get().projects) {
              deps.onActivity?.({
                type: "project-added",
                projectId: project.id,
                projectName: project.name,
              });
            }
            if (doc.sessions && typeof doc.sessions === "object") {
              for (const p of get().projects) {
                if (get().sessions.some((s) => s.projectId === p.id)) continue;
                const twin = persisted.find((q) => q.path === p.path);
                const saved =
                  parseSessions(doc.sessions[p.id]) ??
                  (twin ? parseSessions(doc.sessions[twin.id]) : null);
                if (saved) {
                  const work = saved.filter((session) => session.kind === "work");
                  if (work.length > 0) reviveSessions(p, work);
                  const deferred = saved.filter((session) => session.kind !== "work");
                  if (deferred.length > 0) pendingSessions.set(p.id, deferred);
                }
              }
              for (const target of get().remoteTargets) {
                const projectId = remoteProjectId(target);
                if (
                  get().sessions.some((session) => session.projectId === projectId)
                ) {
                  continue;
                }
                const saved = parseSessions(doc.sessions[projectId]);
                if (saved) pendingSessions.set(projectId, saved);
              }
            }
            const active = get().activeProjectId;
            if (active) ensureSession(active);
            if (hadRuntimeProjects) await persist();
          } finally {
            resolveHydrationGate();
          }
        })();
        return hydration;
      },

      flushPersistence,

      async addProject(path: string) {
        await hydrationSettled();
        const norm = normalizePath(await canonicalize(path));
        const existing = get().projects.find((p) => nativeEquals(p.path, norm));
        if (existing) {
          await get().setActiveProject(existing.id);
          return;
        }
        const project: Project = {
          id: newId(),
          name: nativeBasename(norm),
          path: norm,
        };
        set((s) => ({ projects: [...s.projects, project] }));
        deps.onActivity?.({
          type: "project-added",
          projectId: project.id,
          projectName: project.name,
        });
        await get().setActiveProject(project.id);
      },

      async removeProject(id: string) {
        await hydrationSettled();
        const { projects, sessions } = get();
        const removed = projects.find((p) => p.id === id);
        if (!removed) return;

        const doomed = sessions.filter((s) => s.projectId === id);
        set((s) => {
          const remaining = s.projects.filter((p) => p.id !== id);
          const active = { ...s.activeSessionByProject };
          delete active[id];
          const openTabs = { ...s.openTabs };
          delete openTabs[id];
          const reviewChecks = { ...s.reviewChecks };
          delete reviewChecks[removed.path];
          const voiceVocabulary = { ...s.voiceVocabulary };
          delete voiceVocabulary[removed.path];
          const expandedProjects = { ...s.expandedProjects };
          delete expandedProjects[id];
          if (s.activeProjectId === id && remaining[0]) {
            expandedProjects[remaining[0].id] = true;
          }
          return {
            projects: remaining,
            sessions: s.sessions.filter((sess) => sess.projectId !== id),
            activeSessionByProject: active,
            openTabs,
            reviewChecks,
            voiceVocabulary,
            expandedProjects,
            activeProjectId:
              s.activeProjectId === id
                ? (remaining[0]?.id ?? null)
                : s.activeProjectId,
          };
        });
        deps.onActivity?.({ type: "project-removed", projectId: id });
        pendingSessions.delete(id);
        for (const session of doomed)
          lastForegroundBySession.delete(session.id);
        for (const sess of doomed) {
          if (!sess.exited) deps.onSessionExited?.(removed, sess);
          await deps.registry.close(sess.id);
        }
        deps.onProjectRemoved?.(removed.path);
        const nextActive = get().activeProjectId;
        if (nextActive && !ensureSession(nextActive)) {
          emitSelectedSessionActivity(nextActive);
        }
        await persist();
      },

      async setActiveProject(id: string) {
        await hydrationSettled();
        const remoteTarget = remoteTargetForProjectId(get().remoteTargets, id);
        if (
          !get().projects.some((p) => p.id === id) &&
          !remoteTarget
        ) {
          return;
        }
        if (remoteTarget && !canUseRemote()) return;
        if (get().activeProjectId === id) {
          set((s) => ({
            expandedProjects: { ...s.expandedProjects, [id]: true },
          }));
          return;
        }
        set((s) => ({
          activeProjectId: id,
          expandedProjects: { ...s.expandedProjects, [id]: true },
        }));
        if (!ensureSession(id)) emitSelectedSessionActivity(id);
        await persist();
      },

      addSession(
        projectId: string,
        base?: string,
        workspaceId?: string,
        options?: AddSessionOptions,
      ): string | null {
        const { projects, remoteTargets, sessions, shellBase } = get();
        const project = projects.find((p) => p.id === projectId);
        const remoteTarget = remoteTargetForProjectId(remoteTargets, projectId);
        if (!project && !remoteTarget) return null;
        if (remoteTarget && !canUseRemote()) return null;
        const chat = options?.kind === "chat";
        const work = options?.kind === "work";
        if (work && remoteTarget) return null;
        if (
          deps.autoStartTerminal === false &&
          project &&
          !chat &&
          !work &&
          !options?.projectScopedTerminal &&
          (!workspaceId ||
            !sessions.some(
              (session) =>
                session.projectId === projectId && session.id === workspaceId,
            ))
        ) {
          return null;
        }
        const requestedBase = base ?? shellBase;
        const nameBase =
          remoteTarget && !chat && !isRemoteSessionName(requestedBase)
            ? remoteSessionBase(base ?? remoteTarget.host)
            : requestedBase;

        const escaped = nameBase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const suffixes = sessions
          .filter((s) => s.projectId === projectId)
          .map((s) => {
            const m = s.name.match(new RegExp(`^${escaped} (\\d+)$`));
            return m ? Number(m[1]) : 0;
          });
        const name = `${nameBase} ${Math.max(0, ...suffixes) + 1}`;

        const session: SessionMeta = {
          id: newId(),
          projectId,
          ...(workspaceId ? { workspaceId } : {}),
          name,
          ...(remoteTarget || isRemoteSessionName(nameBase)
            ? { remote: true }
            : {}),
          ...(chat ? { kind: "chat" as const } : {}),
          ...(work ? { kind: "work" as const } : {}),
        };
        set((s) => ({
          sessions: [...s.sessions, session],
          ...(work
            ? {}
            : {
                activeSessionByProject: {
                  ...s.activeSessionByProject,
                  [projectId]: session.id,
                },
              }),
        }));
        deps.onActivity?.({
          type: "session-created",
          projectId,
          sessionId: session.id,
          name: session.name,
        });
        if (!work) emitSelectedSessionActivity(projectId);
        if (!chat && !work) {
          const ready = deps.registry.open(session.id, project?.path ?? "");
          if (ready) void ready.catch(() => undefined);
          deps.onSessionStarted?.(
            project ?? {
              id: projectId,
              name:
                remoteTarget!.path.split("/").filter(Boolean).at(-1) ??
                remoteTarget!.host,
              path: remoteTarget!.path,
            },
            session,
            base ?? null,
          );
          if (remoteTarget) {
            void (async () => {
              await ready;
              await deps.registry.ready?.(session.id);
              await deps.registry.write(
                session.id,
                `${buildSshProjectLaunch(
                  remoteTarget,
                  options?.remoteCommand,
                )}\r`,
              );
            })().catch((error) => {
              console.error("kodade: remote terminal launch failed:", error);
            });
          }
        }
        persistDebounced();
        return session.id;
      },

      addChatThread(projectId: string, base: string): string | null {
        return get().addSession(projectId, base, undefined, { kind: "chat" });
      },

      addWorkSession(projectId: string): string | null {
        return get().addSession(projectId, "work", undefined, { kind: "work" });
      },

      addTerminal(
        projectId: string,
        workspaceId: string,
        base?: string,
      ): string | null {
        const root = get().sessions.find(
          (session) =>
            session.projectId === projectId &&
            (session.workspaceId ?? session.id) === workspaceId,
        );
        if (!root) return null;
        return get().addSession(projectId, base, root.workspaceId ?? root.id);
      },

      adoptTerminalGroup(
        projectId: string,
        terminalWorkspaceId: string,
        chatId: string,
      ) {
        const { sessions } = get();
        const chat = sessions.find(
          (session) =>
            session.projectId === projectId &&
            session.id === chatId &&
            isChatSession(session),
        );
        const root = sessions.find(
          (session) =>
            session.projectId === projectId &&
            session.id === terminalWorkspaceId &&
            !isChatSession(session) &&
            !isWorkSession(session),
        );
        if (!chat || !root || root.workspaceId) return;
        set((s) => ({
          sessions: s.sessions.map((session) =>
            session.projectId === projectId &&
            !isChatSession(session) &&
            !isWorkSession(session) &&
            (session.workspaceId ?? session.id) === terminalWorkspaceId
              ? { ...session, workspaceId: chatId }
              : session,
          ),
        }));
        persistDebounced();
      },

      async launchInSession(command: string, base: string) {
        const projectId = get().activeProjectId;
        if (!projectId) throw new Error("open a project first");
        const remoteTarget = remoteTargetForProjectId(
          get().remoteTargets,
          projectId,
        );
        if (remoteTarget && !canUseRemote()) {
          throw new Error("remote projects require Ködade Pro");
        }
        const remoteCommand =
          remoteTarget && !command.startsWith("exec ")
            ? `exec ${command}`
            : command;
        const selectedId = get().activeSessionByProject[projectId];
        const selected = get().sessions.find((session) => session.id === selectedId);
        const chatSelected = !!selected && isChatSession(selected);
        const existingOwnedTerminal = chatSelected
          ? get().sessions.find(
              (session) =>
                session.projectId === projectId &&
                !isChatSession(session) &&
                session.workspaceId === selected!.id,
            )
          : undefined;
        const usedProjectScope =
          !remoteTarget && deps.autoStartTerminal === false && !chatSelected;
        const escapedBase = (base ?? get().shellBase).replace(
          /[.*+?^${}()|[\]\\]/g,
          "\\$&",
        );
        const baseNameRe = new RegExp(`^${escapedBase} \\d+$`);
        const isReusableTerminal = (session: SessionMeta): boolean =>
          session.projectId === projectId &&
          !session.exited &&
          !ownsNoPty(session) &&
          baseNameRe.test(session.name) &&
          !(
            session.workspaceId !== undefined &&
            get().sessions.some(
              (owner) => owner.id === session.workspaceId && ownsNoPty(owner),
            )
          );
        const projectTerminalHost = usedProjectScope
          ? get().sessions.find(isReusableTerminal)
          : undefined;
        const sessionId =
          !remoteTarget && deps.autoStartTerminal === false
            ? chatSelected
              ? (existingOwnedTerminal?.id ?? get().addTerminal(projectId, selected!.id, base))
              : (projectTerminalHost?.id ??
                  get().addSession(projectId, base, undefined, {
                    projectScopedTerminal: true,
                  }))
            : get().addSession(
                projectId,
                base,
                undefined,
                remoteTarget ? { remoteCommand } : undefined,
              );
        if (!sessionId) {
          throw new Error("could not create a terminal session");
        }
        if (remoteTarget) return;
        if (deps.autoStartTerminal === false && chatSelected) {
          get().setActiveSession(projectId, selected!.id);
        } else if (usedProjectScope) {
          get().setActiveSession(projectId, sessionId);
        }
        await deps.registry.ready?.(sessionId);
        await deps.registry.write(sessionId, `${command}\r`);
      },

      async closeSession(id: string) {
        const session = get().sessions.find((s) => s.id === id);
        if (!session) return;
        const workspaceId = session.workspaceId ?? session.id;

        let fallbackSelected = false;
        set((s) => {
          let sessions = s.sessions.filter((x) => x.id !== id);
          if (workspaceId === session.id) {
            const promoted = sessions.find(
              (candidate) =>
                candidate.projectId === session.projectId &&
                candidate.workspaceId === workspaceId,
            );
            if (promoted) {
              sessions = sessions.map((candidate) => {
                if (candidate.id === promoted.id) {
                  return { ...candidate, workspaceId: undefined };
                }
                return candidate.projectId === session.projectId &&
                  candidate.workspaceId === workspaceId
                  ? { ...candidate, workspaceId: promoted.id }
                  : candidate;
              });
            }
          }
          const active = { ...s.activeSessionByProject };
          if (active[session.projectId] === id) {
            const fallback = sessions
              .filter((x) => x.projectId === session.projectId)
              .at(-1);
            if (fallback) {
              active[session.projectId] = fallback.id;
              fallbackSelected = true;
            } else delete active[session.projectId];
          }
          return { sessions, activeSessionByProject: active };
        });
        deps.onActivity?.({
          type: "session-closed",
          projectId: session.projectId,
          sessionId: id,
        });
        lastForegroundBySession.delete(id);
        if (fallbackSelected && get().activeProjectId === session.projectId) {
          emitSelectedSessionActivity(session.projectId);
        }
        if (!ownsNoPty(session)) await deps.registry.close(id);
        deps.onSessionRemoved?.(session);
        if (!ownsNoPty(session) && !session.exited) {
          const project = get().projects.find(
            (candidate) => candidate.id === session.projectId,
          );
          if (project) deps.onSessionExited?.(project, session);
        }
        persistDebounced();
      },

      async closeWorkspace(id: string) {
        const selected = get().sessions.find((session) => session.id === id);
        if (!selected) return;
        const workspaceId = selected.workspaceId ?? selected.id;
        const terminalIds = get()
          .sessions.filter(
            (session) =>
              session.projectId === selected.projectId &&
              (session.workspaceId ?? session.id) === workspaceId,
          )
          .map((session) => session.id);
        for (const terminalId of terminalIds) {
          await get().closeSession(terminalId);
        }
      },

      setActiveSession(projectId: string, sessionId: string) {
        const selectableId = selectableSessionId(projectId, sessionId);
        if (!selectableId) return;
        set((s) => ({
          activeSessionByProject: {
            ...s.activeSessionByProject,
            [projectId]: selectableId,
          },
        }));
        emitSelectedSessionActivity(projectId);
      },

      async activateSession(projectId: string, sessionId: string) {
        await hydrationSettled();
        const selectableId = selectableSessionId(projectId, sessionId);
        if (!selectableId) return;
        set((s) => ({
          activeProjectId: projectId,
          activeSessionByProject: {
            ...s.activeSessionByProject,
            [projectId]: selectableId,
          },
          expandedProjects: { ...s.expandedProjects, [projectId]: true },
        }));
        emitSelectedSessionActivity(projectId);
        await persist();
      },

      cycleSession(direction: 1 | -1) {
        const {
          activeProjectId,
          activeSessionByProject,
          remoteTargets,
          sessions,
        } = get();
        if (!activeProjectId) return;
        const chatOnly =
          deps.autoStartTerminal === false &&
          !remoteTargetForProjectId(remoteTargets, activeProjectId);
        const projectSessions = sessions.filter(
          (session) =>
            session.projectId === activeProjectId &&
            (!chatOnly || isChatSession(session)),
        );
        if (projectSessions.length < 2) return;
        const currentId = activeSessionByProject[activeProjectId];
        const idx = projectSessions.findIndex((s) => s.id === currentId);
        const from = idx === -1 ? (direction === 1 ? -1 : 0) : idx;
        const next =
          (from + direction + projectSessions.length) % projectSessions.length;
        get().setActiveSession(activeProjectId, projectSessions[next].id);
      },

      async cycleProject(direction: 1 | -1) {
        const { projects, remoteTargets, activeProjectId } = get();
        const projectIds = [
          ...projects.map((project) => project.id),
          ...(canUseRemote() ? remoteTargets.map(remoteProjectId) : []),
        ];
        if (projectIds.length < 2) return;
        const idx = projectIds.findIndex((id) => id === activeProjectId);
        const from = idx === -1 ? (direction === 1 ? -1 : 0) : idx;
        const next =
          (from + direction + projectIds.length) % projectIds.length;
        await get().setActiveProject(projectIds[next]);
      },

      setLayout(sizes: PaneSizes) {
        if (!isPaneSizes(sizes)) return;
        set({ layout: sizes });
        persistDebounced();
      },

      setShellLayout(next: ShellLayout) {
        if (!isShellLayout(next)) return;
        if (sameShellLayout(get().shellLayout, next)) return;
        shellLayoutPersisted = true;
        set({ shellLayout: next });
        persistDebounced();
      },

      setShellV2Enabled(shellV2Enabled: boolean) {
        shellChoiceMadeThisSession = true;
        if (shellV2Enabled) shellLayoutPersisted = true;
        if (get().shellV2Enabled !== shellV2Enabled) set({ shellV2Enabled });
        void persistAfterHydration();
      },

      setTheme(theme: string) {
        if (!theme || get().theme === theme) return;
        set({ theme });
        void persistAfterHydration();
      },

      setChatProvider(chatProvider: string) {
        if (!isChatProvider(chatProvider) || get().chatProvider === chatProvider) {
          return;
        }
        set({ chatProvider });
        void persistAfterHydration();
      },

      setSidebarMode(sidebarMode: SidebarMode) {
        if (!isSidebarMode(sidebarMode) || get().sidebarMode === sidebarMode)
          return;
        set({ sidebarMode });
        void persistAfterHydration();
      },

      toggleSidebarMode() {
        get().setSidebarMode(get().sidebarMode === "full" ? "rail" : "full");
      },

      setFilesCollapsed(filesCollapsed: boolean) {
        if (get().filesCollapsed === filesCollapsed) return;
        set({ filesCollapsed });
        void persistAfterHydration();
      },

      toggleFilesPanel() {
        get().setFilesCollapsed(!get().filesCollapsed);
      },

      setProjectColor(projectId: string, colorId: string | null) {
        if (colorId !== null && !isProjectColorId(colorId)) return;
        const project = get().projects.find((p) => p.id === projectId);
        if (!project || project.color === colorId) return;
        set((s) => ({
          projects: s.projects.map((p) =>
            p.id === projectId ? { ...p, color: colorId ?? undefined } : p,
          ),
        }));
        void persistAfterHydration();
      },

      setOpenTabs(projectId: string, paths: string[]) {
        if (
          !get().projects.some((p) => p.id === projectId) &&
          !remoteTargetForProjectId(get().remoteTargets, projectId)
        ) {
          return;
        }
        if (!isOpenTabs(paths)) return;
        set((s) => ({ openTabs: { ...s.openTabs, [projectId]: paths } }));
        persistDebounced();
      },

      pinRemoteTarget(target: RemoteTarget) {
        const clean = parseRemoteTarget(target);
        if (!clean) return;
        const key = remoteTargetKey(clean);
        if (get().remoteTargets.some((t) => remoteTargetKey(t) === key)) return;
        set((s) => ({ remoteTargets: [...s.remoteTargets, clean] }));
        void persistAfterHydration();
      },

      unpinRemoteTarget(target: RemoteTarget) {
        const key = remoteTargetKey(target);
        if (!get().remoteTargets.some((t) => remoteTargetKey(t) === key))
          return;
        const projectId = remoteProjectId(target);
        const doomed = get().sessions.filter(
          (session) => session.projectId === projectId,
        );
        set((s) => {
          const remoteTargets = s.remoteTargets.filter(
            (candidate) => remoteTargetKey(candidate) !== key,
          );
          const activeSessionByProject = { ...s.activeSessionByProject };
          delete activeSessionByProject[projectId];
          const expandedProjects = { ...s.expandedProjects };
          delete expandedProjects[projectId];
          const openTabs = { ...s.openTabs };
          delete openTabs[projectId];
          return {
            remoteTargets,
            sessions: s.sessions.filter(
              (session) => session.projectId !== projectId,
            ),
            activeSessionByProject,
            expandedProjects,
            openTabs,
            activeProjectId:
              s.activeProjectId === projectId
                ? (s.projects[0]?.id ??
                  (remoteTargets[0]
                    ? remoteProjectId(remoteTargets[0])
                    : null))
                : s.activeProjectId,
          };
        });
        pendingSessions.delete(projectId);
        for (const session of doomed) {
          lastForegroundBySession.delete(session.id);
          deps.onActivity?.({
            type: "session-closed",
            projectId,
            sessionId: session.id,
          });
          if (!ownsNoPty(session)) {
            void deps.registry.close(session.id);
          }
          deps.onSessionRemoved?.(session);
        }
        void persistAfterHydration();
      },

      setReviewChecks(projectRoot: string, scopeKey: string, paths: string[]) {
        if (!get().projects.some((p) => p.path === projectRoot)) return;
        if (!isOpenTabs(paths)) return;
        set((s) => {
          const forProject = { ...(s.reviewChecks[projectRoot] ?? {}) };
          forProject[scopeKey] = { paths, updatedAt: Date.now() };
          return {
            reviewChecks: {
              ...s.reviewChecks,
              [projectRoot]: capReviewScopes(forProject),
            },
          };
        });
        persistDebounced();
      },

      setVoicePreferences(preferences: VoicePreferences) {
        const normalized = normalizeVoicePreferences(preferences);
        if (sameVoicePreferences(get().voicePreferences, normalized)) return;
        set({ voicePreferences: normalized });
        void persistAfterHydration();
      },

      setLocalModelPreferences(preferences: LocalModelPreferences) {
        const normalized = normalizeLocalModelPreferences(preferences);
        if (sameLocalModelPreferences(get().localModelPreferences, normalized))
          return;
        set({ localModelPreferences: normalized });
        void persistAfterHydration();
      },

      setAmbientPromptEnabled(enabled: boolean) {
        if (get().ambientPromptEnabled === enabled) return;
        set({ ambientPromptEnabled: enabled });
        void persistAfterHydration();
      },

      setAmbientPromptOverride(text: string | null) {
        const normalized = normalizeAmbientOverride(text);
        if (get().ambientPromptOverride === normalized) return;
        set({ ambientPromptOverride: normalized });
        void persistAfterHydration();
      },

      setMemoryAgentAccess(preference: MemoryAgentAccessPreference) {
        const normalized = normalizeMemoryAgentAccess(preference);
        const current = get().memoryAgentAccess;
        if (
          current.enabled === normalized.enabled &&
          current.access === normalized.access
        ) {
          return;
        }
        set({ memoryAgentAccess: normalized });
        void persistAfterHydration();
      },

      setVoiceVocabularyTerms(projectRoot: string, terms: string[]) {
        if (!get().projects.some((p) => p.path === projectRoot)) return;
        if (!isOpenTabs(terms)) return;
        const cleaned = capVoiceVocabularyTerms([
          ...new Set(terms.map((term) => term.trim()).filter(Boolean)),
        ]);
        set((s) => {
          const next = { ...s.voiceVocabulary };
          if (cleaned.length > 0) next[projectRoot] = cleaned;
          else delete next[projectRoot];
          return { voiceVocabulary: next };
        });
        persistDebounced();
      },

      markSessionExited(id: string) {
        const session = get().sessions.find((candidate) => candidate.id === id);
        if (!session || session.exited) return;
        const project = get().projects.find(
          (candidate) => candidate.id === session.projectId,
        );
        set((s) => ({
          sessions: s.sessions.map((x) =>
            x.id === id ? { ...x, exited: true, autoName: undefined } : x,
          ),
        }));
        lastForegroundBySession.delete(id);
        if (project) deps.onSessionExited?.(project, session);
        persistDebounced();
      },

      setShellBase(name: string) {
        if (name) set({ shellBase: name });
      },

      renameSession(id: string, name: string) {
        const trimmed = name.trim();
        if (!trimmed) return;
        set((s) => ({
          sessions: s.sessions.map((x) =>
            x.id === id
              ? { ...x, name: trimmed, nameLocked: true, autoName: undefined }
              : x,
          ),
        }));
        persistDebounced();
      },

      toggleProjectExpanded(projectId: string) {
        if (
          !get().projects.some((p) => p.id === projectId) &&
          !remoteTargetForProjectId(get().remoteTargets, projectId)
        ) {
          return;
        }
        set((s) => ({
          expandedProjects: {
            ...s.expandedProjects,
            [projectId]: !s.expandedProjects[projectId],
          },
        }));
      },

      async pollForeground() {
        if (!deps.foreground || isHidden()) return;
        const myPoll = ++pollSeq;
        const { activeProjectId, sessions, shellBase, expandedProjects } =
          get();
        if (!activeProjectId) return;
        const visible = sessions.filter(
          (s) =>
            (s.projectId === activeProjectId ||
              expandedProjects[s.projectId]) &&
            !s.exited &&
            !ownsNoPty(s),
        );

        const results = await Promise.all(
          visible.map(async (s) => {
            try {
              return {
                id: s.id,
                name: await deps.foreground!.foreground(s.id),
              };
            } catch {
              return { id: s.id, name: null };
            }
          }),
        );

        if (myPoll < latestPoll) return;
        latestPoll = myPoll;

        const activityFacts: WorkspaceActivityFact[] = [];
        const foregroundBySession = new Map(
          results.map((result) => [result.id, result.name]),
        );
        set((s) => {
          let changed = false;
          const sessions = s.sessions.map((sess) => {
            const foreground = foregroundBySession.get(sess.id);
            if (foreground === undefined) return sess;
            if (sess.exited) return sess;
            const fg = foreground;
            const isIdle =
              !fg ||
              SHELL_NAMES.has(fg) ||
              fg === shellBase ||
              fg === s.shellBase;
            const process = isIdle ? null : fg;
            const hadForeground = lastForegroundBySession.has(sess.id);
            if (
              hadForeground
                ? lastForegroundBySession.get(sess.id) !== process
                : process !== null
            ) {
              lastForegroundBySession.set(sess.id, process);
              activityFacts.push({
                type: "terminal-foreground",
                projectId: sess.projectId,
                sessionId: sess.id,
                process,
              });
            }
            const autoName = sess.nameLocked
              ? undefined
              : (process ?? undefined);
            if (sess.autoName === autoName) return sess;
            changed = true;
            return { ...sess, autoName };
          });
          return changed ? { sessions } : {};
        });
        for (const fact of activityFacts) deps.onActivity?.(fact);
      },

      startForegroundPolling() {
        if (pollHandle !== null) return;
        pollHandle = setTimer(
          () => void get().pollForeground(),
          pollIntervalMs,
        );
      },

      stopForegroundPolling() {
        if (pollHandle === null) return;
        clearTimer(pollHandle);
        pollHandle = null;
      },
    };
  });
}
