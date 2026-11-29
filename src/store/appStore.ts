import {
  agent as tauriAgent,
  browser as tauriBrowser,
  config as tauriConfig,
  externalUrls as tauriExternalUrls,
  files as tauriFiles,
  foreground as tauriForeground,
  git as tauriGit,
  kodwork as tauriKodwork,
  github as tauriGithub,
  local as tauriLocal,
  ipc as tauriIpc,
  memory as tauriMemory,
  platform as tauriPlatform,
  provider as tauriProvider,
  ssh as tauriSsh,
  storage as tauriStorage,
  vox as tauriVox,
  isTauriRuntime,
} from "../ipc/transport";
import { createActivityAdapters } from "../activity/adapters";
import { createActivityModule } from "../activity/activity";
import { createMemoryStore } from "../memory/store";
import { rootsWithGitCheckpointEvents } from "../memory/commit-observer";
import { createChatStore } from "../chat/store";
import { createKodworkStore } from "../kodwork/store";
import { createPersonaStore } from "../agents/persona-store";
import { createAgentsStore } from "../agents/agents-store";
import { createConnectionStore } from "../agents/connection-store";
import { createConnectionsStore } from "../agents/connections-store";
import { createKodworkLedger } from "../kodwork/ledger";
import { createKodworkPresence } from "../kodwork/presence";
import { tauriKodworkPresencePlatform } from "../kodwork/tauri-presence";
import { templatesFromKodSkills } from "../kodwork/templates";
import { createOllamaChatRuntime } from "../chat/ollama";
import { formatProjectMemory } from "../memory/provider-context";
import { createProvidersStore } from "../providers/store";
import {
  ensureBrowserAgentSetup,
  removeBrowserAgentSetup,
  verifiedBrowserMcpBinaryPath,
} from "../browser/agent-setup";
import { activateBrowserForAgent } from "../browser/agent-activation";
import { createGithubStore } from "../github/store";
import { ambientPromptFor } from "../harness/ambient";
import { createHarnessAdapter } from "../harness/adapters/shared";
import { createReadOnlyHarnessAdapter } from "../harness/adapters/read";
import { SessionRegistry } from "../terminal/registry";
import { createXtermFactory } from "../terminal/xterm-factory";
import { applyCssVars, toXtermTheme } from "../themes/applier";
import { installShortcuts } from "../shortcuts/dispatcher";
import { setComboOverrides } from "../shortcuts/bindings";
import { createFilesStore } from "./files";
import { openAgentRun } from "../components/shell/agent-runs";
import { buildScanContext, createHarnessStore } from "./harness";
import { inspectKodSkills } from "../harness/kodskills";
import { createReviewStore } from "./review";
import { createWorkingTreeSummaryStore } from "../chat/working-tree";
import { createSshStore } from "./ssh";
import { createRemoteFilesStore } from "./remoteFiles";
import { routeFileDrop } from "./drop-routing";
import { createProjectsStore, isChatSession, isWorkSession } from "./projects";
import { remoteTargetForProjectId } from "../ssh/model";
import { createThemeStore } from "./theme";
import { EDITOR_BROWSER_ID } from "../browser/constants";
import { entitlements } from "../app/entitlements";
import {
  insertAtCaret,
  isTextInsertionTarget,
  terminalTextForInsertion,
} from "../voice/insertion";
import { VoiceModelManager, type VoicePreferences } from "../voice/models";
import { createVoiceStore, type VoiceContext } from "../voice/store";
import type { VoiceTarget } from "../voice/reducer";
import type { CleanupProvider } from "../voice/cleanup/pipeline";
import { harvestVocabulary } from "../voice/vocabulary/harvest";
import { hasFeature as licenseHasFeature } from "../license";
import { FEATURES } from "../license/features";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  createActivityPersistenceBridge,
  installTauriCloseCapture,
  installWebCloseCapture,
  rememberWorkspaceRegistration,
} from "../memory/capture";
import { nativeEquals, nativeRelativePath } from "../platform/native-path";
import { RELEASE_MANIFEST } from "../release/manifest";
import { AVAILABLE_PROVIDERS } from "../providers/catalog";

export const activityModule = createActivityModule({
  reducedMotion: () =>
    typeof matchMedia === "function" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches,
});
const activityAdapters = createActivityAdapters(activityModule);
const activityPersistence = createActivityPersistenceBridge();

function terminalActivityContext(sessionId: string) {
  const session = appStore
    .getState()
    .sessions.find((item) => item.id === sessionId);
  return session
    ? { projectId: session.projectId, sessionId: session.id }
    : null;
}

export const registry = new SessionRegistry(
  createXtermFactory(tauriIpc, {
    onSessionDead: (id, code) => {
      const context = terminalActivityContext(id);
      appStore.getState().markSessionExited(id);
      if (context) {
        activityAdapters.terminalExited(
          context.projectId,
          context.sessionId,
          code,
        );
      }
    },
    onSessionOutput: (id) => {
      const context = terminalActivityContext(id);
      if (context)
        activityAdapters.terminalOutput(context.projectId, context.sessionId);
    },
  }),
);
export const appStore = createProjectsStore({
  storage: tauriStorage,
  registry,
  autoStartTerminal: false,
  canUseRemote: () =>
    RELEASE_MANIFEST.features.ssh &&
    entitlements.hasFeature(FEATURES.sshPro),
  canonicalize: (path) => tauriPlatform.canonicalize(path),
  onProjectRemoved: (path) => filesStore.getState().dropTabsForRoot(path),
  onSessionStarted: (project, session, provider) => {
    void activityPersistence.recordActivity(project, "sessionStarted", {
      sessionId: session.id,
      provider,
    });
    if (provider) {
      void activityPersistence.recordActivity(project, "providerLaunched", {
        sessionId: session.id,
        provider,
      });
    }
  },
  onSessionExited: (project, session) => {
    void activityPersistence.recordActivity(project, "sessionExited", {
      sessionId: session.id,
    });
  },
  onSessionRemoved: (session) => {
    if (session.kind === "chat") {
      void chatStore.getState().removeThread(session.id);
    } else if (session.kind === "work") {
      void kodworkStore.getState().removeTask(session.id);
    }
  },
  foreground: tauriForeground,
  onActivity: (fact) => {
    activityAdapters.workspace(fact);
    if (fact.type !== "terminal-foreground") return;
    const project = appStore
      .getState()
      .projects.find((candidate) => candidate.id === fact.projectId);
    if (project) void activityPersistence.workspaceFact(project, fact);
  },
});

export function resolveVoiceTarget(): VoiceTarget | null {
  const focused = document.activeElement;
  const state = appStore.getState();
  const projectId = state.activeProjectId;
  const sessionId = projectId
    ? state.activeSessionByProject[projectId]
    : undefined;
  const session = state.sessions.find(
    (candidate) => candidate.id === sessionId,
  );
  const activeSession =
    session && session.projectId === projectId && !session.exited
      ? session
      : null;
  const micButtonFocused =
    focused instanceof Element &&
    !!focused.closest("[data-voice-terminal-control]");
  if ((registry.containsNode(focused) || micButtonFocused) && activeSession) {
    return {
      kind: "terminal",
      sessionId: activeSession.id,
      anchor:
        focused instanceof HTMLElement
          ? focused.getBoundingClientRect()
          : undefined,
    };
  }
  if (isTextInsertionTarget(focused)) {
    return {
      kind: "text-input",
      element: focused,
      anchor: focused.getBoundingClientRect(),
    };
  }
  if (activeSession) {
    return { kind: "terminal", sessionId: activeSession.id };
  }
  return null;
}

async function insertVoiceText(
  target: VoiceTarget,
  text: string,
): Promise<void> {
  if (target.kind === "terminal") {
    await registry.write(
      target.sessionId,
      terminalTextForInsertion(target.sessionId, text, (sessionId) =>
        registry.bracketedPasteMode(sessionId),
      ),
    );
    return;
  }
  insertAtCaret(target.element, text);
}

function providerForActiveSession(): CleanupProvider {
  const state = appStore.getState();
  const projectId = state.activeProjectId;
  const sessionId = projectId
    ? state.activeSessionByProject[projectId]
    : undefined;
  const session = state.sessions.find((s) => s.id === sessionId);
  const label =
    `${session?.autoName ?? ""} ${session?.name ?? ""}`.toLowerCase();
  if (label.includes("claude")) return "claude";
  if (label.includes("codex")) return "codex";
  if (label.includes("grok")) return "grok";
  return "generic";
}

function harvestFilesForRoot(root: string): string[] {
  const children = filesStore.getState().children;
  const paths: string[] = [];
  for (const entries of Object.values(children)) {
    for (const entry of entries) {
      if (!entry.isDir)
        paths.push(nativeRelativePath(entry.path, root) ?? entry.path);
    }
  }
  return paths;
}

function activeProjectSessions() {
  const state = appStore.getState();
  const projectId = state.activeProjectId;
  if (!projectId) return { projectId: null as string | null, sessions: [] };
  const sessions = state.sessions.filter((session) => session.projectId === projectId);
  const remoteProject = remoteTargetForProjectId(state.remoteTargets, projectId);
  return {
    projectId,
    sessions: remoteProject ? sessions : sessions.filter(isChatSession),
  };
}

export const voiceCommandActions = {
  sessionCount: () => activeProjectSessions().sessions.length,
  newSession: () => {
  },
  switchTerminal: (index: number): boolean => {
    const { projectId, sessions } = activeProjectSessions();
    const target = sessions[index - 1];
    if (!projectId || !target) return false;
    appStore.getState().setActiveSession(projectId, target.id);
    return true;
  },
  nextTerminal: () => appStore.getState().cycleSession(1),
  prevTerminal: () => appStore.getState().cycleSession(-1),
  submit: async () => {
    const state = appStore.getState();
    const projectId = state.activeProjectId;
    const sessionId = projectId
      ? state.activeSessionByProject[projectId]
      : undefined;
    if (!sessionId) return;
    await registry.write(sessionId, "\r").catch(() => undefined);
  },
};

function resolveVoiceContext(): VoiceContext | null {
  const state = appStore.getState();
  const project = state.projects.find((p) => p.id === state.activeProjectId);
  if (!project) return null;
  const userTerms = state.voiceVocabulary[project.path] ?? [];
  const vocabulary = harvestVocabulary({
    files: harvestFilesForRoot(project.path),
    userTerms,
  });
  return { vocabulary, provider: providerForActiveSession() };
}

export const voiceStore = createVoiceStore(
  {
    vox: tauriVox,
    models: new VoiceModelManager(tauriVox),
    resolveTarget: resolveVoiceTarget,
    insert: insertVoiceText,
    savePreferences: (preferences) =>
      appStore.getState().setVoicePreferences(preferences),
    openMicrophonePrivacySettings: () =>
      tauriExternalUrls.openMicrophonePrivacySettings(),
    hasFeature: (feature) => licenseHasFeature(feature),
    resolveContext: resolveVoiceContext,
    commands: voiceCommandActions,
  },
  appStore.getState().voicePreferences,
);

function syncVoiceShortcutOverrides(preferences: VoicePreferences): void {
  setComboOverrides({
    ...(preferences.pushToTalkCombo
      ? { "push-to-talk": preferences.pushToTalkCombo }
      : {}),
    ...(preferences.pushToTalkCommandCombo
      ? { "push-to-talk-command": preferences.pushToTalkCommandCombo }
      : {}),
  });
}

syncVoiceShortcutOverrides(appStore.getState().voicePreferences);

appStore.subscribe((state, previous) => {
  if (state.voicePreferences !== previous.voicePreferences) {
    voiceStore.setState({ preferences: state.voicePreferences });
    syncVoiceShortcutOverrides(state.voicePreferences);
  }
});
export const filesStore = createFilesStore({
  files: tauriFiles,
  onTabsChanged: (root, tabs) => {
    const state = appStore.getState();
    const project = state.projects.find((p) => p.path === root);
    const projectId =
      project?.id ??
      (remoteTargetForProjectId(state.remoteTargets, root) ? root : null);
    if (projectId) state.setOpenTabs(projectId, tabs);
  },
  onActivity: (fact) => {
    const state = appStore.getState();
    const project = state.projects.find((item) => item.path === fact.root);
    if (!project) return;
    activityAdapters.file(
      fact,
      project.id,
      state.activeSessionByProject[project.id] ?? null,
    );
  },
  onBrowserTabClosed: () => {
    void tauriBrowser.destroy(EDITOR_BROWSER_ID).catch(() => undefined);
  },
  onFileOpened: (root, path) => captureFileActivity(root, path, "fileOpened"),
  onFileSaved: (root, path) => captureFileActivity(root, path, "fileSaved"),
  onFileMutated: (path) => kodworkStore.getState().noteHumanChange(path),
  onRemotePreviewClosed: (host, path) =>
    remoteFilesStore.getState().clearPreview(host, path),
  onRemoteFilesClosed: (host, path) =>
    remoteFilesStore.getState().clearListing({ host, path }),
});
export const githubStore = createGithubStore(tauriGithub);
export const workingTreeSummaryStore = createWorkingTreeSummaryStore(tauriGit);
export const harnessStore = createHarnessStore({
  config: tauriConfig,
  adapters: [
    ...["claude", "codex", "grok", "opencode"].map((cli) =>
      createHarnessAdapter(cli, tauriConfig),
    ),
    ...(RELEASE_MANIFEST.features.local
      ? [createReadOnlyHarnessAdapter("kodade-local", tauriConfig)]
      : []),
  ],
});
export const reviewStore = createReviewStore({
  git: tauriGit,
  github: tauriGithub,
  terminal: registry,
  watch: tauriFiles,
  reviewChecks: {
    load: (projectRoot, scopeKey) =>
      appStore.getState().reviewChecks[projectRoot]?.[scopeKey]?.paths ?? [],
    save: (projectRoot, scopeKey, paths) =>
      appStore.getState().setReviewChecks(projectRoot, scopeKey, paths),
  },
  onChatTargetSelected: (target) => chatStore.getState().setReviewTarget(target.threadId, target),
});
export const memoryStore = createMemoryStore({
  ipc: tauriMemory,
  onWorkspaceLinked: (workspace, previousRoot) => {
    rememberWorkspaceRegistration(workspace, previousRoot);
    const state = appStore.getState();
    const active = state.projects.find(
      (project) => project.id === state.activeProjectId,
    );
    if (active && nativeEquals(active.path, workspace.canonicalRoot)) {
      void activityPersistence.ensureInitialProjectOpened(active);
    }
  },
});

export const sshStore = createSshStore({ ssh: tauriSsh });

export const remoteFilesStore = createRemoteFilesStore({ ssh: tauriSsh });

appStore.subscribe((state, prev) => {
  if (state.activeProjectId === prev.activeProjectId) return;
  const previousProject = prev.projects.find(
    (p) => p.id === prev.activeProjectId,
  );
  const project = state.projects.find((p) => p.id === state.activeProjectId);
  const remoteProjectId =
    state.activeProjectId &&
    remoteTargetForProjectId(state.remoteTargets, state.activeProjectId)
      ? state.activeProjectId
      : null;
  void activityPersistence.projectSelectionChanged(
    previousProject ?? null,
    project ?? null,
  );
  void synchronizeProjectFiles(
    project?.path ?? null,
    project?.id ?? remoteProjectId,
  ).catch(
    (error) => {
      console.error("kodade: active project file sync failed:", error);
    },
  );
});

let projectFilesSync:
  | {
      root: string | null;
      projectId: string | null;
      promise: Promise<void>;
    }
  | undefined;

function synchronizeProjectFiles(
  root: string | null,
  projectId: string | null,
): Promise<void> {
  if (
    projectFilesSync &&
    projectFilesSync.root === root &&
    projectFilesSync.projectId === projectId
  ) {
    return projectFilesSync.promise;
  }
  const promise = rerootAndRestoreTabs(root, projectId);
  projectFilesSync = { root, projectId, promise };
  void promise.catch(() => {
    if (projectFilesSync?.promise === promise) projectFilesSync = undefined;
  });
  return promise;
}

async function rerootAndRestoreTabs(
  root: string | null,
  projectId: string | null,
) {
  if (!root && projectId) {
    await filesStore.getState().setRemoteScope(projectId);
  } else {
    await filesStore.getState().setRoot(root);
  }
  if (!projectId) return;
  const scope = root ?? projectId;
  if (filesStore.getState().getTabsForRoot(scope).length > 0) return;
  const saved = appStore.getState().openTabs[projectId];
  if (saved && saved.length > 0)
    await filesStore.getState().restoreTabs(scope, saved);
}

export function installAppShortcuts(): () => void {
  return installShortcuts({
    actions: {
      toggleSidebar: () => appStore.getState().toggleSidebarMode(),
      toggleFiles: () => appStore.getState().toggleFilesPanel(),
      newSession: () => {
      },
      saveFile: () => void filesStore.getState().saveFile(),
      nextSession: () => appStore.getState().cycleSession(1),
      prevSession: () => appStore.getState().cycleSession(-1),
      nextProject: () => appStore.getState().cycleProject(1),
      prevProject: () => appStore.getState().cycleProject(-1),
      closeTab: () => {
        const active = filesStore.getState().activeTab;
        if (active) filesStore.getState().closeTab(active);
      },
      nextTab: () => filesStore.getState().cycleTab(1),
      prevTab: () => filesStore.getState().cycleTab(-1),
      startVoice: () => void voiceStore.getState().press(),
      startVoiceCommand: () => void voiceStore.getState().pressCommand(),
      stopVoice: () => void voiceStore.getState().release(),
      cancelVoice: () => void voiceStore.getState().cancelCapture(),
    },
    isTerminalFocused: (target) =>
      registry.containsNode(target as Node | null) ||
      registry.containsNode(document.activeElement),
    isEditorFocused: (target) =>
      isInCodeMirror(target as Node | null) ||
      isInCodeMirror(document.activeElement),
  });
}

function isInCodeMirror(node: Node | null): boolean {
  const el = node instanceof Element ? node : (node?.parentElement ?? null);
  return !!el?.closest(".cm-editor");
}

export const ollamaChatRuntime = createOllamaChatRuntime();

export const chatStore = createChatStore({
  agent: tauriAgent,
  storage: tauriStorage,
  git: tauriGit,
  projectRoot: (projectId) =>
    appStore.getState().projects.find((project) => project.id === projectId)
      ?.path ?? null,
  ambientPrompt: () =>
    ambientPromptFor(
      appStore.getState().ambientPromptEnabled,
      appStore.getState().ambientPromptOverride,
    ),
  memoryContext: async (projectRoot) => {
    const workspace = await tauriMemory.resolveWorkspace(projectRoot);
    if (!workspace) return null;
    return formatProjectMemory(await tauriMemory.context(workspace.id));
  },
  remoteTarget: (projectId) =>
    RELEASE_MANIFEST.features.ssh &&
    entitlements.hasFeature(FEATURES.sshPro)
      ? remoteTargetForProjectId(appStore.getState().remoteTargets, projectId)
      : null,
  ollama: ollamaChatRuntime,
  activity: {
    streamed: (projectId, threadId) =>
      activityAdapters.terminalOutput(projectId, threadId),
    attention: (projectId, threadId, reason) =>
      activityModule.observe(
        reason === null
          ? {
              type: "attention-reported",
              projectId,
              sessionId: threadId,
              attention: "none",
              provenance: "provider",
              at: Date.now(),
            }
          : {
              type: "attention-reported",
              projectId,
              sessionId: threadId,
              attention: "needs-user",
              provenance: "provider",
              reason,
              at: Date.now(),
            },
      ),
  },
});

export const kodworkStore = createKodworkStore({
  agent: tauriAgent,
  storage: tauriStorage,
  memory: tauriMemory,
  ledger: createKodworkLedger({ ipc: tauriKodwork, git: tauriGit }),
  templates: {
    async list(projectRoot, providerId) {
      const context = await buildScanContext(tauriConfig, projectRoot);
      const model = await inspectKodSkills(
        tauriConfig,
        context,
        licenseHasFeature(FEATURES.harnessPro),
      );
      return templatesFromKodSkills(model, providerId);
    },
  },
  createScheduledSession: (projectId) =>
    appStore.getState().addWorkSession(projectId),
  projectRoot: (projectId) =>
    appStore.getState().projects.find((project) => project.id === projectId)
      ?.path ?? null,
  ambientPrompt: () =>
    ambientPromptFor(
      appStore.getState().ambientPromptEnabled,
      appStore.getState().ambientPromptOverride,
    ),
  enabled: () => RELEASE_MANIFEST.features.work,
  activity: {
    streamed: (projectId, taskId) =>
      activityAdapters.terminalOutput(projectId, taskId),
    working: (projectId, taskId, process) =>
      activityAdapters.workspace({
        type: "terminal-foreground",
        projectId,
        sessionId: taskId,
        process,
      }),
    attention: (projectId, taskId, reason) =>
      activityModule.observe(
        reason === null
          ? {
              type: "attention-reported",
              projectId,
              sessionId: taskId,
              attention: "none",
              provenance: "provider",
              at: Date.now(),
            }
          : {
              type: "attention-reported",
              projectId,
              sessionId: taskId,
              attention: "needs-user",
              provenance: "provider",
              reason,
              at: Date.now(),
            },
      ),
  },
});

export const personaStore = createPersonaStore({ storage: tauriStorage });
export const agentsStore = createAgentsStore({ store: personaStore });

export const connectionStore = createConnectionStore({ storage: tauriStorage });
export const connectionsStore = createConnectionsStore({ store: connectionStore });

const kodworkPresence = createKodworkPresence({
  platform: tauriKodworkPresencePlatform,
  enabled: () => RELEASE_MANIFEST.features.work && isTauriRuntime(),
  openTask: (taskId) => {
    const task = kodworkStore.getState().tasks[taskId];
    if (!task) return;
    const shellV2 =
      RELEASE_MANIFEST.features.shell && appStore.getState().shellV2Enabled;
    if (shellV2) {
      void openAgentRun(kodworkStore, agentsStore, task.projectId, taskId).then(
        () => {
          const state = appStore.getState();
          state.setShellLayout({ ...state.shellLayout, activeTab: "task" });
        },
      );
      return;
    }
    void appStore.getState().setActiveProject(task.projectId).then(async () => {
      await kodworkStore.getState().openTask(task.id, task.projectId);
      filesStore.getState().openKodworkTab(task.id);
    });
  },
});
export const providersStore = createProvidersStore({
  ipc: tauriProvider,
  local: tauriLocal,
  providers: AVAILABLE_PROVIDERS,
  launch: (command, base) => appStore.getState().launchInSession(command, base),
  hasFeature: (feature) => licenseHasFeature(feature),
  isDesktop: isTauriRuntime(),
  isRemoteProject: () => {
    const state = appStore.getState();
    return (
      RELEASE_MANIFEST.features.ssh &&
      entitlements.hasFeature(FEATURES.sshPro) &&
      !!state.activeProjectId &&
      !!remoteTargetForProjectId(state.remoteTargets, state.activeProjectId)
    );
  },
});

const darkQuery =
  typeof matchMedia === "function"
    ? matchMedia("(prefers-color-scheme: dark)")
    : null;
export const themeStore = createThemeStore({
  prefersDark: () => darkQuery?.matches ?? true,
  save: (selection) => appStore.getState().setTheme(selection),
  apply: (theme) => {
    applyCssVars(theme);
    registry.setTheme(toXtermTheme(theme));
  },
});

darkQuery?.addEventListener("change", () => {
  themeStore.getState().systemAppearanceChanged();
});

let initStarted = false;
let kodworkScheduleTimer: ReturnType<typeof setInterval> | null = null;

async function reconcileAutomaticBrowserAgentSetup(): Promise<void> {
  await providersStore.getState().detectAll();
  const installedClis = Object.entries(providersStore.getState().statuses)
    .filter(([, status]) => status.status === "installed")
    .map(([id]) => id);
  const binary = await tauriMemory.mcpBinaryPath();
  const input = {
    config: tauriConfig,
    binaryPath: verifiedBrowserMcpBinaryPath(binary),
    installedClis,
  };
  const enabled = RELEASE_MANIFEST.features.browser;
  const result = enabled
    ? await ensureBrowserAgentSetup(input)
    : await removeBrowserAgentSetup(input);
  for (const error of result.errors) {
    console.warn(
      `kodade: browser agent ${enabled ? "setup" : "cleanup"}: ${error}`,
    );
  }
}

async function routeBrowserForAgent(event: {
  projectRoot: string;
  url: string | null;
}): Promise<void> {
  const routed = await activateBrowserForAgent(event, {
    projects: appStore.getState().projects,
    setActiveProject: (id) => appStore.getState().setActiveProject(id),
    syncProjectFiles: (path, id) => synchronizeProjectFiles(path, id),
    openBrowserTab: () => filesStore.getState().openBrowserTab(),
    setBrowserUrl: (url) => filesStore.getState().setBrowserUrl(url),
  });
  if (!routed) {
    console.warn(
      `kodade: browser agent requested an unopened project: ${event.projectRoot}`,
    );
  }
}

export async function initApp(): Promise<void> {
  if (initStarted) return;
  initStarted = true;

  themeStore.getState().reapply();

  installAppShortcuts();
  if (RELEASE_MANIFEST.features.voice) voiceStore.getState().start();
  void chatStore
    .getState()
    .start()
    .catch((error) => {
      console.error("kodade: unable to listen for KödChat run events", error);
    });
  void chatStore.getState().refreshOllama();
  if (RELEASE_MANIFEST.features.work) {
    void kodworkStore
      .getState()
      .start()
      .catch((error) => {
        console.error("kodade: unable to listen for KödWork run events", error);
      });
    if (isTauriRuntime()) {
      void kodworkPresence.start().catch((error) => {
        console.error("kodade: unable to listen for KödWork notifications", error);
      });
      kodworkStore.subscribe((state) => {
        void kodworkPresence.observe(state.tasks).catch((error) => {
          console.error("kodade: unable to update KödWork presence", error);
        });
      });
      void kodworkPresence.observe(kodworkStore.getState().tasks).catch((error) => {
        console.error("kodade: unable to initialize KödWork presence", error);
      });
    }
  }
  if (RELEASE_MANIFEST.features.browser && isTauriRuntime()) {
    void tauriBrowser
      .onAgentActivate((event) => {
        void routeBrowserForAgent(event).catch((error) => {
          console.error("kodade: browser agent activation failed:", error);
        });
      })
      .catch((error) => {
        console.error("kodade: unable to install browser agent activation", error);
      });
  }

  const activeProjectForClose = () => {
    const state = appStore.getState();
    return (
      state.projects.find((project) => project.id === state.activeProjectId) ??
      null
    );
  };
  if (isTauriRuntime()) {
    void installTauriCloseCapture({
      appWindow: getCurrentWindow(),
      activeProject: activeProjectForClose,
      bridge: activityPersistence,
    }).catch((error) => {
      console.error("kodade: unable to install final activity capture", error);
    });
  } else {
    installWebCloseCapture({
      activeProject: activeProjectForClose,
      bridge: activityPersistence,
    });
  }

  try {
    appStore.getState().setShellBase(await tauriPlatform.shellName());
  } catch (err) {
    console.error("kodade: shell name lookup failed:", err);
  }

  if (isTauriRuntime()) {
    void reconcileAutomaticBrowserAgentSetup().catch((error) => {
      console.error("kodade: automatic browser agent setup failed:", error);
    });
  } else {
    void providersStore.getState().detectAll();
  }

  appStore.getState().startForegroundPolling();

  await filesStore.getState().startWatchingChanges();
  let commitObservation: ReturnType<typeof setTimeout> | null = null;
  const pendingCommitRoots = new Set<string>();
  await tauriFiles.onChanged((event) => {
    const roots = rootsWithGitCheckpointEvents(
      event.paths,
      appStore.getState().projects.map((project) => project.path),
    );
    if (roots.length === 0) return;
    for (const root of roots) pendingCommitRoots.add(root);
    if (commitObservation !== null) clearTimeout(commitObservation);
    commitObservation = setTimeout(() => {
      commitObservation = null;
      const observedRoots = [...pendingCommitRoots];
      pendingCommitRoots.clear();
      for (const root of observedRoots) {
        void observeProjectCommit(root);
      }
    }, 250);
  });

  try {
    await appStore.getState().hydrate();
    themeStore.getState().setSelection(appStore.getState().theme);
    const active = appStore.getState();
    const activeProject = active.projects.find(
      (p) => p.id === active.activeProjectId,
    );
    if (activeProject) {
      await synchronizeProjectFiles(activeProject.path, activeProject.id);
      await activityPersistence.ensureInitialProjectOpened(activeProject);
    }
    if (RELEASE_MANIFEST.features.work) {
      const workSessions = active.sessions.filter(isWorkSession);
      await Promise.all(
        workSessions.map((session) =>
          kodworkStore.getState().openTask(session.id, session.projectId),
        ),
      );
      await kodworkStore.getState().reconcileSchedules();
      if (kodworkScheduleTimer === null) {
        kodworkScheduleTimer = setInterval(() => {
          void kodworkStore.getState().tickSchedules().catch((error) => {
            console.error("kodade: KödWork scheduler failed", error);
          });
        }, 30_000);
      }
    }
  } catch (err) {
    console.error("kodade: hydrate failed:", err);
  } finally {
    await tauriPlatform.onFileDrop((drop) => {
      void routeFileDrop(drop, {
        platform: tauriPlatform,
        projects: appStore,
        registry,
      });
    });
  }
}

async function observeProjectCommit(projectRoot: string) {
  try {
    const workspace = await tauriMemory.resolveWorkspace(projectRoot);
    if (!workspace) return;
    const head = (await tauriGit.run(projectRoot, ["rev-parse", "--verify", "HEAD"]))
      .stdout.trim();
    if (!head) return;
    const checkpoint = await tauriMemory.observeCommit(workspace.id, head);
    if (checkpoint && memoryStore.getState().workspace?.id === workspace.id) {
      await memoryStore.getState().refresh();
    }
  } catch (error) {
    console.error("kodade: working-memory commit observation failed:", error);
  }
}

function captureFileActivity(
  root: string,
  path: string,
  kind: "fileOpened" | "fileSaved",
) {
  const project = appStore
    .getState()
    .projects.find((candidate) => candidate.path === root);
  const relativePath = nativeRelativePath(path, root);
  if (project && relativePath) {
    const sessionId = appStore.getState().activeSessionByProject[project.id] ?? null;
    void activityPersistence.recordActivity(project, kind, { relativePath, sessionId });
  }
}
