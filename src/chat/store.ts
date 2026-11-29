import { createStore, type StoreApi } from "zustand/vanilla";
import {
  AVAILABLE_PROVIDERS,
  DEFAULT_CHAT_SPEED,
  type ChatAccessLevel,
  type ChatSpeed,
  type Provider,
  type ProviderModel,
} from "../providers/catalog";
import type { ChatMessage } from "../inference/backend";
import type { AgentStreamAdapter, AgentStreamEvent } from "../agents/contract";
import { adapterFor } from "../agents/registry";
import type { AgentIpc, GitIpc, StorageIpc, Unlisten } from "../ipc/contract";
import { boundProviderMemory } from "../memory/provider-context";
import { buildRemoteAgentSpawn } from "../ssh/command";
import type { RemoteTarget } from "../ssh/model";
import {
  MAX_THREAD_ENTRIES,
  chatDocName,
  newThread,
  parsePersistedThread,
  titleFromMessage,
  toPersistedThread,
  type ChatEntry,
  type ChatThread,
  type ChatReviewTarget,
} from "./model";
import {
  OLLAMA_UNAVAILABLE_MESSAGE,
  type OllamaChatRuntime,
  type OllamaModel,
} from "./ollama";

export type ChatActivityHooks = {
  streamed?(projectId: string, threadId: string): void;
  attention?(projectId: string, threadId: string, reason: string | null): void;
};

export type ChatDeps = {
  agent: AgentIpc;
  storage: StorageIpc;
  git?: GitIpc;
  projectRoot(projectId: string): string | null;
  memoryContext?(projectRoot: string): Promise<string | null>;
  ambientPrompt?: () => string | null;
  remoteTarget?(projectId: string): RemoteTarget | null;
  adapters?: (providerId: string) => AgentStreamAdapter | null;
  providers?: readonly Provider[];
  ollama?: OllamaChatRuntime;
  newId?: () => string;
  now?: () => number;
  activity?: ChatActivityHooks;
  persistDebounceMs?: number;
  setTimeout?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout?: (handle: ReturnType<typeof setTimeout>) => void;
  streamDetachMs?: number;
  modelDiscoveryTimeoutMs?: number;
  modelDiscoverySetTimeout?: (
    fn: () => void,
    ms: number,
  ) => ReturnType<typeof setTimeout>;
  modelDiscoveryClearTimeout?: (handle: ReturnType<typeof setTimeout>) => void;
};

export type ProviderModelState = {
  status: "idle" | "loading" | "ready" | "unavailable";
  models: ProviderModel[];
  message: string | null;
};

export function providerModelKey(providerId: string, projectId?: string): string {
  return projectId ? `${projectId}::${providerId}` : providerId;
}

export type ChatState = {
  threads: Record<string, ChatThread>;
  loaded: Record<string, boolean>;
  ollama: {
    status: "idle" | "loading" | "ready" | "unavailable";
    models: OllamaModel[];
    message: string | null;
  };
  providerModels: Record<string, ProviderModelState>;

  start(): Promise<Unlisten>;
  openThread(threadId: string, projectId: string, providerId: string): Promise<void>;
  setProvider(threadId: string, providerId: string): void;
  setModel(threadId: string, model: string | null): void;
  setAccess(threadId: string, access: ChatAccessLevel): void;
  setThinking(threadId: string, thinking: string | null): void;
  setSpeed(threadId: string, speed: ChatSpeed): void;
  setReviewTarget(threadId: string, target: ChatReviewTarget): void;
  refreshOllama(): Promise<void>;
  refreshProviderModels(providerId: string, projectId?: string): Promise<void>;
  canSend(threadId: string): boolean;
  send(threadId: string, text: string): Promise<void>;
  cancel(threadId: string): Promise<void>;
  removeThread(threadId: string): Promise<void>;
  flush(threadId: string): Promise<void>;
};

const DEFAULT_PERSIST_DEBOUNCE_MS = 400;
const DEFAULT_STREAM_DETACH_MS = 15_000;
const MAX_BUFFERED_NATIVE_LINES = 256;
const MAX_BUFFERED_NATIVE_RUNS = 32;
const MAX_COMPLETED_NATIVE_RUNS = 32;
const DEFAULT_MODEL_DISCOVERY_TIMEOUT_MS = 10_000;
const MAX_MODEL_DISCOVERY_LINES = 2_048;
const MAX_MODEL_DISCOVERY_LINE_LENGTH = 512;
const MAX_DISCOVERED_MODELS = 512;
function promptWithMemory(prompt: string, memory: string | null): string {
  return memory
    ? `${memory}\n\n## Current request\n${prompt}`
    : prompt;
}

export function parseProviderModelLines(lines: readonly string[]): ProviderModel[] {
  const models: ProviderModel[] = [];
  const seen = new Set<string>();
  for (const raw of lines.slice(0, MAX_MODEL_DISCOVERY_LINES)) {
    const id = raw
      .slice(0, MAX_MODEL_DISCOVERY_LINE_LENGTH + 1)
      .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
      .trim();
    if (
      id.length === 0 ||
      id.length > 255 ||
      !/^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}\/[A-Za-z0-9~][A-Za-z0-9._:@+~/-]{0,189}$/.test(id) ||
      seen.has(id)
    ) {
      continue;
    }
    seen.add(id);
    models.push({ id, label: id });
    if (models.length === MAX_DISCOVERED_MODELS) break;
  }
  return models;
}

function threadIdOfRun(runId: string): string {
  const hash = runId.lastIndexOf("#");
  return hash === -1 ? runId : runId.slice(0, hash);
}

export function createChatStore(deps: ChatDeps): StoreApi<ChatState> {
  const newId = deps.newId ?? (() => crypto.randomUUID());
  const now = deps.now ?? (() => Date.now());
  const adapters = deps.adapters ?? adapterFor;
  const providers = deps.providers ?? AVAILABLE_PROVIDERS;
  const setTimer = deps.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimeout ?? ((handle) => clearTimeout(handle));
  const debounceMs = deps.persistDebounceMs ?? DEFAULT_PERSIST_DEBOUNCE_MS;
  const streamDetachMs = deps.streamDetachMs ?? DEFAULT_STREAM_DETACH_MS;
  const modelDiscoveryTimeoutMs =
    deps.modelDiscoveryTimeoutMs ?? DEFAULT_MODEL_DISCOVERY_TIMEOUT_MS;
  const setModelDiscoveryTimer =
    deps.modelDiscoverySetTimeout ?? ((fn, ms) => setTimeout(fn, ms));
  const clearModelDiscoveryTimer =
    deps.modelDiscoveryClearTimeout ?? ((handle) => clearTimeout(handle));

  type Run = {
    runId: string;
    parser?: ReturnType<AgentStreamAdapter["createParser"]>;
    abort?: () => void;
    messageEntries: Map<string, string>;
    thinkingEntries: Map<string, string>;
    toolEntries: Map<string, string>;
    conversationId: number;
    turn: number;
    detachTimer?: ReturnType<typeof setTimeout>;
  };
  const runs = new Map<string, Run>();
  const preflights = new Map<string, object>();
  const runByRunId = new Map<string, string>();
  const turns = new Map<string, number>();
  const nativeLiveRunIds = new Set<string>();
  const bufferedNativeLines = new Map<string, string[]>();
  const completedNativeRuns = new Map<
    string,
    { lines: string[]; code: number | null; stderr: string }
  >();
  let liveRunReconciliations = 0;
  const exitedNativeRunIds = new Set<string>();
  type ModelDiscoveryRun = {
    providerId: string;
    catalogKey: string;
    token: number;
    lines: string[];
    timeout: ReturnType<typeof setTimeout>;
    resolve(): void;
  };
  const modelDiscoveryRuns = new Map<string, ModelDiscoveryRun>();
  const modelDiscoveryTokens = new Map<string, number>();
  const modelRefreshes = new Map<string, Promise<void>>();
  let modelDiscoverySequence = 0;
  let ollamaRefreshToken = 0;

  const pending = new Map<string, ReturnType<typeof setTimeout>>();
  let writeChain: Promise<void> = Promise.resolve();

  const store = createStore<ChatState>((set, get) => {
    const captureReviewTarget = async (threadId: string, projectRoot: string, isCurrent: () => boolean) => {
      const existing = get().threads[threadId]?.reviewTarget;
      if (existing || !deps.git) return;
      let baselineSha: string | null = null;
      let branch: string | null = null;
      try {
        const head = await deps.git.run(projectRoot, ["rev-parse", "--verify", "HEAD"]);
        baselineSha = head.stdout.trim() || null;
      } catch {
      }
      try {
        const current = await deps.git.run(projectRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
        branch = current.stdout.trim() || null;
      } catch {
      }
      if (!isCurrent()) return;
      patch(threadId, (thread) =>
        thread.reviewTarget
          ? thread
          : {
              ...thread,
              reviewTarget: {
                threadId,
                executionRoot: projectRoot,
                baselineSha,
                branch,
                sharedCheckout: true,
                pullRequest: null,
                selectedWorktreeRoot: null,
              },
            },
      );
    };
    const persistNow = (threadId: string): Promise<void> => {
      const thread = get().threads[threadId];
      if (!thread) return Promise.resolve();
      const doc = JSON.stringify(toPersistedThread(thread));
      const run = async () => {
        try {
          await deps.storage.writeDoc(chatDocName(threadId), doc);
        } catch (error) {
          console.error(`kodade: KödChat transcript write failed (${threadId}):`, error);
        }
      };
      writeChain = writeChain.then(run);
      return writeChain;
    };

    const persistDebounced = (threadId: string) => {
      const existing = pending.get(threadId);
      if (existing) clearTimer(existing);
      pending.set(
        threadId,
        setTimer(() => {
          pending.delete(threadId);
          void persistNow(threadId);
        }, debounceMs),
      );
    };

    const patch = (threadId: string, change: (thread: ChatThread) => ChatThread) => {
      set((state) => {
        const thread = state.threads[threadId];
        if (!thread) return state;
        const next = change(thread);
        if (next === thread) return state;
        return {
          threads: {
            ...state.threads,
            [threadId]: { ...next, updatedAt: now() },
          },
        };
      });
    };

    const appendEntry = (threadId: string, entry: ChatEntry) => {
      patch(threadId, (thread) => ({
        ...thread,
        entries: [...thread.entries, entry].slice(-MAX_THREAD_ENTRIES),
      }));
    };

    const clearDetachTimer = (run: Run) => {
      if (!run.detachTimer) return;
      clearTimer(run.detachTimer);
      run.detachTimer = undefined;
    };

    const armDetachTimer = (threadId: string, run: Run) => {
      clearDetachTimer(run);
      run.detachTimer = setTimer(() => {
        if (runs.get(threadId)?.runId !== run.runId) return;
        patch(threadId, (thread) =>
          thread.status === "working" ? { ...thread, status: "detached" } : thread,
        );
      }, streamDetachMs);
    };

    const resumeStream = (threadId: string, run: Run) => {
      armDetachTimer(threadId, run);
      patch(threadId, (thread) =>
        thread.status === "detached" ? { ...thread, status: "working" } : thread,
      );
    };

    const replaceEntry = (
      threadId: string,
      entryId: string,
      change: (entry: ChatEntry) => ChatEntry,
    ) => {
      patch(threadId, (thread) => ({
        ...thread,
        entries: thread.entries.map((entry) =>
          entry.id === entryId ? change(entry) : entry,
        ),
      }));
    };

    const applyEvent = (threadId: string, run: Run, event: AgentStreamEvent) => {
      const thread = get().threads[threadId];
      if (!thread) return;
      switch (event.type) {
        case "session":
          patch(threadId, (current) => ({ ...current, resumeId: event.sessionId }));
          return;
        case "message-delta": {
          const existing = run.messageEntries.get(event.messageId);
          if (existing) {
            replaceEntry(threadId, existing, (entry) =>
              entry.kind === "message"
                ? { ...entry, text: entry.text + event.text }
                : entry,
            );
          } else {
            const id = newId();
            run.messageEntries.set(event.messageId, id);
            appendEntry(threadId, {
              kind: "message",
              id,
              role: "assistant",
              text: event.text,
              conversationId: run.conversationId,
              streaming: true,
              providerMessageId: event.messageId,
            });
          }
          deps.activity?.streamed?.(thread.projectId, threadId);
          return;
        }
        case "message-complete": {
          const existing = run.messageEntries.get(event.messageId);
          if (existing) {
            replaceEntry(threadId, existing, (entry) =>
              entry.kind === "message"
                ? {
                    kind: "message",
                    id: entry.id,
                    role: "assistant",
                    text: event.message.content,
                    conversationId: entry.conversationId ?? run.conversationId,
                    providerMessageId: entry.providerMessageId ?? event.messageId,
                  }
                : entry,
            );
          } else {
            const id = newId();
            run.messageEntries.set(event.messageId, id);
            appendEntry(threadId, {
              kind: "message",
              id,
              role: "assistant",
              text: event.message.content,
              conversationId: run.conversationId,
              providerMessageId: event.messageId,
            });
          }
          deps.activity?.streamed?.(thread.projectId, threadId);
          return;
        }
        case "thinking-delta": {
          const existing = run.thinkingEntries.get(event.messageId);
          if (existing) {
            replaceEntry(threadId, existing, (entry) =>
              entry.kind === "thinking" ? { ...entry, text: entry.text + event.text } : entry,
            );
          } else {
            const id = newId();
            run.thinkingEntries.set(event.messageId, id);
            appendEntry(threadId, {
              kind: "thinking",
              id,
              text: event.text,
              providerMessageId: event.messageId,
            });
          }
          return;
        }
        case "thinking-complete": {
          const existing = run.thinkingEntries.get(event.messageId);
          if (existing) {
            replaceEntry(threadId, existing, (entry) =>
              entry.kind === "thinking" ? { ...entry, text: event.text } : entry,
            );
          } else {
            const id = newId();
            run.thinkingEntries.set(event.messageId, id);
            appendEntry(threadId, {
              kind: "thinking",
              id,
              text: event.text,
              providerMessageId: event.messageId,
            });
          }
          return;
        }
        case "plan":
          appendEntry(threadId, { kind: "plan", id: newId(), items: event.items });
          return;
        case "tool-call-started": {
          const id = newId();
          run.toolEntries.set(event.callId, id);
          appendEntry(threadId, {
            kind: "tool",
            id,
            call: event.call,
            outcome: null,
            providerCallId: event.callId,
          });
          deps.activity?.streamed?.(thread.projectId, threadId);
          return;
        }
        case "tool-call-completed": {
          const entryId = run.toolEntries.get(event.callId);
          if (!entryId) return;
          replaceEntry(threadId, entryId, (entry) =>
            entry.kind === "tool" ? { ...entry, outcome: event.outcome } : entry,
          );
          return;
        }
        case "auth-error":
          appendEntry(threadId, {
            kind: "error",
            id: newId(),
            message: event.message,
            auth: true,
          });
          patch(threadId, (current) => ({ ...current, needsLogin: true }));
          deps.activity?.attention?.(thread.projectId, threadId, "needs login");
          return;
        case "error":
          appendEntry(threadId, { kind: "error", id: newId(), message: event.message });
          patch(threadId, (current) => ({ ...current, status: "error" }));
          deps.activity?.attention?.(thread.projectId, threadId, "the agent failed");
          return;
        case "done":
          return;
      }
    };

    const settle = (threadId: string, run: Run) => {
      if (runs.get(threadId)?.runId !== run.runId) return;
      clearDetachTimer(run);
      runs.delete(threadId);
      runByRunId.delete(run.runId);
      patch(threadId, (thread) => ({
        ...thread,
        status: thread.status === "error" ? "error" : "idle",
        entries: thread.entries.map((entry) =>
          entry.kind === "message" && entry.streaming
            ? {
                kind: "message",
                id: entry.id,
                role: entry.role,
                text: entry.text,
                conversationId: entry.conversationId,
              }
            : entry,
        ),
      }));
      const thread = get().threads[threadId];
      if (thread) {
        deps.activity?.attention?.(
          thread.projectId,
          threadId,
          thread.needsLogin ? "needs login" : null,
        );
      }
      void persistNow(threadId);
    };

    const rebuildRunCorrelations = (thread: ChatThread, run: Run) => {
      let latestProviderMessageId: string | null = null;
      for (const entry of thread.entries) {
        if (entry.kind === "message" && entry.providerMessageId) {
          run.messageEntries.set(entry.providerMessageId, entry.id);
          latestProviderMessageId = entry.providerMessageId;
        }
        if (entry.kind === "thinking" && entry.providerMessageId) {
          run.thinkingEntries.set(entry.providerMessageId, entry.id);
          latestProviderMessageId = entry.providerMessageId;
        }
        if (entry.kind === "tool" && entry.providerCallId) {
          run.toolEntries.set(entry.providerCallId, entry.id);
        }
      }
      if (latestProviderMessageId) run.parser?.seedMessageId?.(latestProviderMessageId);
    };

    const replayBufferedLines = (threadId: string, run: Run) => {
      const lines = bufferedNativeLines.get(run.runId) ?? [];
      bufferedNativeLines.delete(run.runId);
      for (const line of lines) {
        resumeStream(threadId, run);
        for (const event of run.parser?.line(line) ?? []) applyEvent(threadId, run, event);
      }
      if (lines.length) persistDebounced(threadId);
    };

    const discardUnlistedBufferedLines = () => {
      for (const runId of bufferedNativeLines.keys()) {
        if (!nativeLiveRunIds.has(runId)) bufferedNativeLines.delete(runId);
      }
    };

    const bufferNativeLine = (runId: string, line: string) => {
      const lines = bufferedNativeLines.get(runId) ?? [];
      if (
        !lines.length &&
        !bufferedNativeLines.has(runId) &&
        bufferedNativeLines.size >= MAX_BUFFERED_NATIVE_RUNS
      ) {
        return;
      }
      if (lines.length < MAX_BUFFERED_NATIVE_LINES) lines.push(line);
      bufferedNativeLines.set(runId, lines);
    };

    const adoptLiveRun = (threadId: string, runId: string) => {
      const thread = get().threads[threadId];
      if (!thread || runs.has(threadId) || threadIdOfRun(runId) !== threadId) return;
      const adapter = adapters(thread.providerId);
      if (!adapter) return;
      const turn = Number(runId.slice(runId.lastIndexOf("#") + 1));
      const run: Run = {
        runId,
        parser: adapter.createParser({ providerResultIsTerminal: false }),
        messageEntries: new Map(),
        thinkingEntries: new Map(),
        toolEntries: new Map(),
        conversationId: thread.conversationId,
        turn: Number.isSafeInteger(turn) && turn >= 0 ? turn : 0,
      };
      rebuildRunCorrelations(thread, run);
      runs.set(threadId, run);
      runByRunId.set(runId, threadId);
      turns.set(threadId, Math.max(turns.get(threadId) ?? 0, run.turn));
      patch(threadId, (current) => ({ ...current, status: "working", needsLogin: false }));
      armDetachTimer(threadId, run);
      replayBufferedLines(threadId, run);
    };

    const replayCompletedRun = (threadId: string) => {
      const completed = [...completedNativeRuns.entries()].find(
        ([runId]) => threadIdOfRun(runId) === threadId,
      );
      if (!completed) return;
      const [runId, exit] = completed;
      bufferedNativeLines.set(runId, exit.lines);
      adoptLiveRun(threadId, runId);
      const run = runs.get(threadId);
      if (!run || run.runId !== runId) return;
      completedNativeRuns.delete(runId);
      if (run.parser) {
        for (const event of run.parser.end(exit.code, exit.stderr)) applyEvent(threadId, run, event);
      }
      settle(threadId, run);
    };

    const reconcileLiveRun = async (threadId: string) => {
      liveRunReconciliations++;
      try {
        const liveRuns = await deps.agent.listLive();
        const snapshotIds = new Set(liveRuns.map((run) => run.id));
        for (const runId of exitedNativeRunIds) {
          if (!snapshotIds.has(runId)) exitedNativeRunIds.delete(runId);
        }
        nativeLiveRunIds.clear();
        for (const { id } of liveRuns) {
          if (!exitedNativeRunIds.has(id)) nativeLiveRunIds.add(id);
        }
        discardUnlistedBufferedLines();
      } catch (error) {
        console.error(`kodade: KödChat live-run reconciliation failed (${threadId}):`, error);
      } finally {
        liveRunReconciliations--;
      }
      const liveRun = [...nativeLiveRunIds].find((id) => threadIdOfRun(id) === threadId);
      if (liveRun) adoptLiveRun(threadId, liveRun);
    };

    const onLine = (runId: string, line: string) => {
      const discovery = modelDiscoveryRuns.get(runId);
      if (discovery) {
        if (discovery.lines.length < MAX_MODEL_DISCOVERY_LINES) {
          discovery.lines.push(line.slice(0, MAX_MODEL_DISCOVERY_LINE_LENGTH + 1));
        }
        return;
      }
      const threadId = runByRunId.get(runId) ?? threadIdOfRun(runId);
      if (!runs.has(threadId) && nativeLiveRunIds.has(runId)) adoptLiveRun(threadId, runId);
      const run = runs.get(threadId);
      if (!run || run.runId !== runId) {
        if (liveRunReconciliations > 0 || nativeLiveRunIds.has(runId)) bufferNativeLine(runId, line);
        return;
      }
      if (!run.parser) return;
      resumeStream(threadId, run);
      for (const event of run.parser.line(line)) applyEvent(threadId, run, event);
      persistDebounced(threadId);
    };

    const onExit = (runId: string, code: number | null, stderr: string) => {
      const wasLive = nativeLiveRunIds.delete(runId);
      exitedNativeRunIds.add(runId);
      const discovery = modelDiscoveryRuns.get(runId);
      if (discovery) {
        modelDiscoveryRuns.delete(runId);
        clearModelDiscoveryTimer(discovery.timeout);
        if (modelDiscoveryTokens.get(discovery.catalogKey) === discovery.token) {
          const provider = providers.find((entry) => entry.id === discovery.providerId);
          const models = code === 0 ? parseProviderModelLines(discovery.lines) : [];
          set((state) => ({
            providerModels: {
              ...state.providerModels,
              [discovery.catalogKey]: {
                status: code === 0 ? "ready" : "unavailable",
                models,
                message:
                  code === 0
                    ? models.length
                      ? null
                      : `${provider?.name ?? discovery.providerId} returned no models. Default still uses its configured model.`
                    : `Could not load ${provider?.name ?? discovery.providerId} models. Default still uses its configured model.`,
              },
            },
          }));
        }
        discovery.resolve();
        return;
      }
      const threadId = runByRunId.get(runId) ?? threadIdOfRun(runId);
      const run = runs.get(threadId);
      if (!run || run.runId !== runId) {
        const lines = bufferedNativeLines.get(runId) ?? [];
        bufferedNativeLines.delete(runId);
        if (wasLive || lines.length) {
          if (!completedNativeRuns.has(runId) && completedNativeRuns.size === MAX_COMPLETED_NATIVE_RUNS) {
            completedNativeRuns.delete(completedNativeRuns.keys().next().value!);
          }
          completedNativeRuns.set(runId, { lines, code, stderr });
        }
        return;
      }
      if (run.parser) {
        for (const event of run.parser.end(code, stderr)) applyEvent(threadId, run, event);
      }
      settle(threadId, run);
    };

    return {
      threads: {},
      loaded: {},
      ollama: { status: "idle", models: [], message: null },
      providerModels: {},

      async start(): Promise<Unlisten> {
        const offEvent = await deps.agent.onEvent((event) => onLine(event.id, event.line));
        const offExit = await deps.agent.onExit((event) =>
          onExit(event.id, event.code, event.stderr),
        );
        const threadIds = Object.keys(get().threads);
        liveRunReconciliations++;
        try {
          const liveRuns = await deps.agent.listLive();
          const snapshotIds = new Set(liveRuns.map((run) => run.id));
          for (const runId of exitedNativeRunIds) {
            if (!snapshotIds.has(runId)) exitedNativeRunIds.delete(runId);
          }
          nativeLiveRunIds.clear();
          for (const { id } of liveRuns) {
            if (!exitedNativeRunIds.has(id)) nativeLiveRunIds.add(id);
          }
          discardUnlistedBufferedLines();
          for (const threadId of threadIds) {
            const liveRun = [...nativeLiveRunIds].find((id) => threadIdOfRun(id) === threadId);
            if (liveRun) adoptLiveRun(threadId, liveRun);
            else {
              const bufferedRunId = [...bufferedNativeLines.keys()].find(
                (id) => threadIdOfRun(id) === threadId,
              );
              if (bufferedRunId) bufferedNativeLines.delete(bufferedRunId);
            }
          }
        } catch (error) {
          console.error("kodade: KödChat live-run reconciliation failed:", error);
        } finally {
          liveRunReconciliations--;
        }
        return () => {
          offEvent();
          offExit();
        };
      },

      async openThread(threadId: string, projectId: string, providerId: string) {
        if (!get().threads[threadId]) {
          set((state) => ({
            threads: {
              ...state.threads,
              [threadId]: newThread(threadId, projectId, providerId, now()),
            },
          }));
        }
        const remote = deps.remoteTarget?.(projectId) ?? null;
        if (providerId === "ollama") void get().refreshOllama();
        else if (providerFor(providerId)?.stream?.modelDiscovery)
          void get().refreshProviderModels(providerId, projectId);
        if (get().loaded[threadId]) return;
        set((state) => ({ loaded: { ...state.loaded, [threadId]: true } }));
        let raw: string | null = null;
        try {
          raw = await deps.storage.readDoc(chatDocName(threadId));
        } catch (error) {
          console.error(`kodade: KödChat transcript read failed (${threadId}):`, error);
        }
        if (raw) {
          const doc = parsePersistedThread(raw);
          if (doc) {
            const remoteDynamicModels =
              !!remote && !!providerFor(doc.providerId)?.stream?.modelDiscovery;
            patch(threadId, (thread) => ({
              ...thread,
              providerId: doc.providerId,
              title: doc.title,
              resumeId: doc.resumeId,
              conversationId: doc.conversationId,
              model: remoteDynamicModels ? null : doc.model,
              access: doc.access,
              thinking: doc.thinking,
              speed: supportsSpeed(doc.providerId, doc.speed)
                ? doc.speed
                : DEFAULT_CHAT_SPEED,
              reviewTarget: doc.reviewTarget,
              entries: doc.entries,
            }));
            if (doc.providerId === "ollama") void get().refreshOllama();
            else if (providerFor(doc.providerId)?.stream?.modelDiscovery)
              void get().refreshProviderModels(doc.providerId, projectId);
          }
        }
        await reconcileLiveRun(threadId);
        replayCompletedRun(threadId);
      },

      setProvider(threadId: string, providerId: string) {
        if (runs.has(threadId) || preflights.has(threadId)) return;
        const projectId = get().threads[threadId]?.projectId;
        patch(threadId, (thread) =>
          thread.providerId === providerId
            ? thread
            : {
                ...thread,
                providerId,
                resumeId: null,
                conversationId: thread.conversationId + 1,
                model: null,
                thinking: null,
                speed: DEFAULT_CHAT_SPEED,
              },
        );
        if (providerId === "ollama") void get().refreshOllama();
        else if (providerFor(providerId)?.stream?.modelDiscovery)
          void get().refreshProviderModels(providerId, projectId);
        persistDebounced(threadId);
      },

      setModel(threadId: string, model: string | null) {
        if (runs.has(threadId) || preflights.has(threadId)) return;
        patch(threadId, (thread) => {
          if (thread.model === model) return thread;
          return {
            ...thread,
            model,
            conversationId:
              thread.providerId === "ollama"
                ? thread.conversationId + 1
                : thread.conversationId,
          };
        });
        persistDebounced(threadId);
      },

      setAccess(threadId: string, access: ChatAccessLevel) {
        if (runs.has(threadId) || preflights.has(threadId)) return;
        patch(threadId, (thread) =>
          thread.access === access ? thread : { ...thread, access },
        );
        persistDebounced(threadId);
      },

      setThinking(threadId: string, thinking: string | null) {
        if (runs.has(threadId) || preflights.has(threadId)) return;
        patch(threadId, (thread) =>
          thread.thinking === thinking ? thread : { ...thread, thinking },
        );
        persistDebounced(threadId);
      },

      setSpeed(threadId: string, speed: ChatSpeed) {
        if (runs.has(threadId) || preflights.has(threadId)) return;
        patch(threadId, (thread) =>
          supportsSpeed(thread.providerId, speed) && thread.speed !== speed
            ? { ...thread, speed }
            : thread,
        );
        persistDebounced(threadId);
      },

      setReviewTarget(threadId: string, target: ChatReviewTarget) {
        patch(threadId, (thread) => ({ ...thread, reviewTarget: target }));
        persistDebounced(threadId);
      },

      async refreshOllama() {
        if (!deps.ollama) return;
        const refreshToken = ++ollamaRefreshToken;
        set((state) => ({ ollama: { ...state.ollama, status: "loading", message: null } }));
        try {
          const models = await deps.ollama.listModels();
          if (refreshToken !== ollamaRefreshToken) return;
          const available = new Set(models.map((model) => model.id));
          const staleThreadIds = Object.values(get().threads)
            .filter(
              (thread) =>
                thread.providerId === "ollama" &&
                thread.status !== "working" &&
                thread.model !== null &&
                !available.has(thread.model),
            )
            .map((thread) => thread.id);
          set((state) => ({
            ollama: {
              status: "ready",
              models,
              message: models.length ? null : "Ollama is running, but no local models are installed yet.",
            },
            threads: Object.fromEntries(
              Object.entries(state.threads).map(([id, thread]) => [
                id,
                staleThreadIds.includes(id)
                  ? {
                      ...thread,
                      model: null,
                      conversationId: thread.conversationId + 1,
                      updatedAt: now(),
                    }
                  : thread,
              ]),
            ),
          }));
          for (const threadId of staleThreadIds) persistDebounced(threadId);
        } catch (error) {
          if (refreshToken !== ollamaRefreshToken) return;
          set({
            ollama: {
              status: "unavailable",
              models: [],
              message:
                error instanceof Error && error.message
                  ? error.message
                  : OLLAMA_UNAVAILABLE_MESSAGE,
            },
          });
        }
      },

      async refreshProviderModels(providerId: string, projectId?: string) {
        if (projectId && deps.remoteTarget?.(projectId)) return;
        const provider = providerFor(providerId);
        const discovery = provider?.stream?.modelDiscovery;
        if (!provider || !discovery) return;
        const catalogKey = providerModelKey(providerId, projectId);
        const inFlight = modelRefreshes.get(catalogKey);
        if (inFlight) return inFlight;

        const token = (modelDiscoveryTokens.get(catalogKey) ?? 0) + 1;
        modelDiscoveryTokens.set(catalogKey, token);
        const runId = `provider-models:${providerId}#${++modelDiscoverySequence}`;
        set((state) => ({
          providerModels: {
            ...state.providerModels,
            [catalogKey]: {
              status: "loading",
              models: state.providerModels[catalogKey]?.models ?? [],
              message: null,
            },
          },
        }));

        const refresh = new Promise<void>((resolve) => {
          const timeout = setModelDiscoveryTimer(() => {
            const active = modelDiscoveryRuns.get(runId);
            if (!active) return;
            modelDiscoveryRuns.delete(runId);
            if (modelDiscoveryTokens.get(catalogKey) === token) {
              set((state) => ({
                providerModels: {
                  ...state.providerModels,
                  [catalogKey]: {
                    status: "unavailable",
                    models: [],
                    message: `Could not load ${provider.name} models. Default still uses its configured model.`,
                  },
                },
              }));
            }
            void deps.agent.cancel({ id: runId }).catch(() => undefined);
            resolve();
          }, modelDiscoveryTimeoutMs);
          modelDiscoveryRuns.set(runId, {
            providerId,
            catalogKey,
            token,
            lines: [],
            timeout,
            resolve,
          });
          void deps.agent
            .start({
              id: runId,
              cwd: projectId ? (deps.projectRoot(projectId) ?? "") : "",
              bin: provider.bin,
              args: [...discovery.args],
              stdin: "",
            })
            .catch(() => {
              const active = modelDiscoveryRuns.get(runId);
              if (active) clearModelDiscoveryTimer(active.timeout);
              modelDiscoveryRuns.delete(runId);
              if (modelDiscoveryTokens.get(catalogKey) === token) {
                set((state) => ({
                  providerModels: {
                    ...state.providerModels,
                    [catalogKey]: {
                      status: "unavailable",
                      models: [],
                      message: `Could not load ${provider.name} models. Default still uses its configured model.`,
                    },
                  },
                }));
              }
              resolve();
            });
        });
        modelRefreshes.set(catalogKey, refresh);
        try {
          await refresh;
        } finally {
          if (modelRefreshes.get(catalogKey) === refresh)
            modelRefreshes.delete(catalogKey);
        }
      },

      canSend(threadId: string) {
        return !!get().threads[threadId] && !runs.has(threadId) && !preflights.has(threadId);
      },

      async send(threadId: string, text: string) {
        const prompt = text.trim();
        if (!prompt) return;
        const thread = get().threads[threadId];
        if (!thread || runs.has(threadId) || preflights.has(threadId)) return;
        const reservation = {};
        preflights.set(threadId, reservation);
        patch(threadId, (current) => ({ ...current, status: "working" }));
        try {
          let projectMemory: string | null = null;
          const localRoot = deps.projectRoot(thread.projectId);
          if (localRoot && deps.memoryContext) {
            try {
              projectMemory = boundProviderMemory(await deps.memoryContext(localRoot));
            } catch {
              projectMemory = null;
            }
            if (!get().threads[threadId] || preflights.get(threadId) !== reservation || runs.has(threadId)) return;
          }

          if (thread.providerId === "ollama") {
            const runtime = deps.ollama;
            if (!runtime) {
              appendEntry(threadId, { kind: "error", id: newId(), message: OLLAMA_UNAVAILABLE_MESSAGE });
              void persistNow(threadId);
              return;
            }
            if (get().ollama.status !== "ready") await get().refreshOllama();
            const current = get().threads[threadId];
            if (!current || preflights.get(threadId) !== reservation || runs.has(threadId)) return;
            const availableModels = get().ollama.models;
            const selectedModelAvailable =
              current.model !== null &&
              availableModels.some((candidate) => candidate.id === current.model);
            const model = selectedModelAvailable
              ? current.model!
              : availableModels[0]?.id;
            if (!model) {
              appendEntry(threadId, {
                kind: "error",
                id: newId(),
                message: get().ollama.message ?? "Choose or install an Ollama model, then try again.",
              });
              void persistNow(threadId);
              return;
            }
            const conversationId =
              current.model !== null && current.model !== model
                ? current.conversationId + 1
                : current.conversationId;
            if (current.model !== model) {
              patch(threadId, (entry) => ({ ...entry, model, conversationId }));
            }
            const turn = (turns.get(threadId) ?? 0) + 1;
            turns.set(threadId, turn);
            const runId = `${threadId}#${turn}`;
            const controller = new AbortController();
            const run: Run = {
              runId,
              abort: () => controller.abort(),
              messageEntries: new Map(),
              thinkingEntries: new Map(),
              toolEntries: new Map(),
              conversationId,
              turn,
            };
            runs.set(threadId, run);
            runByRunId.set(runId, threadId);
            armDetachTimer(threadId, run);
            const firstMessage = !current.entries.some((entry) => entry.kind === "message");
            appendEntry(threadId, {
              kind: "message",
              id: newId(),
              role: "user",
              text: prompt,
              conversationId,
            });
            patch(threadId, (entry) => ({
              ...entry,
              status: "working",
              needsLogin: false,
              title: firstMessage ? titleFromMessage(prompt) : entry.title,
            }));
            deps.activity?.attention?.(current.projectId, threadId, null);
            deps.activity?.streamed?.(current.projectId, threadId);
            void persistNow(threadId);
            void streamOllama({
              threadId,
              run,
              runtime,
              model,
              controller,
              memoryContext: projectMemory,
              ambient: deps.ambientPrompt?.() ?? null,
            });
            return;
          }

          const adapter = adapters(thread.providerId);
          if (!adapter) {
            appendEntry(threadId, {
              kind: "error",
              id: newId(),
              message: `${thread.providerId} is not yet supported in KödChat. Open a terminal to use it.`,
            });
            void persistNow(threadId);
            return;
          }
          const remoteTarget = deps.remoteTarget?.(thread.projectId) ?? null;
          const projectRoot = localRoot;
          if (projectRoot === null && remoteTarget === null) return;
          if (projectRoot) await captureReviewTarget(threadId, projectRoot, () => preflights.get(threadId) === reservation && !runs.has(threadId));
          const currentThread = get().threads[threadId];
          if (!currentThread || preflights.get(threadId) !== reservation || runs.has(threadId)) return;
          const cwd = remoteTarget ? "" : projectRoot!;

          const turn = (turns.get(threadId) ?? 0) + 1;
          turns.set(threadId, turn);
          const runId = `${threadId}#${turn}`;
          const run: Run = {
            runId,
            parser: adapter.createParser({ providerResultIsTerminal: false }),
            messageEntries: new Map(),
            thinkingEntries: new Map(),
            toolEntries: new Map(),
            conversationId: currentThread.conversationId,
            turn,
          };
          runs.set(threadId, run);
          runByRunId.set(runId, threadId);
          armDetachTimer(threadId, run);

          const firstMessage = !currentThread.entries.some((entry) => entry.kind === "message");
          appendEntry(threadId, {
            kind: "message",
            id: newId(),
            role: "user",
            text: prompt,
            conversationId: currentThread.conversationId,
          });
          patch(threadId, (current) => ({
            ...current,
            status: "working",
            needsLogin: false,
            title: firstMessage ? titleFromMessage(prompt) : current.title,
          }));
          deps.activity?.attention?.(currentThread.projectId, threadId, null);
          deps.activity?.streamed?.(currentThread.projectId, threadId);
          void persistNow(threadId);

          const spawn = adapter.spawn({
            prompt: promptWithMemory(prompt, projectMemory),
            cwd: remoteTarget?.path ?? projectRoot!,
            resumeId: currentThread.resumeId,
            model: currentThread.model,
            access: currentThread.access,
            thinking: currentThread.thinking,
            speed: currentThread.speed,
            ambient: deps.ambientPrompt?.() ?? null,
          });
          const process = remoteTarget
            ? buildRemoteAgentSpawn(remoteTarget, spawn.bin, spawn.args)
            : spawn;
          try {
            await deps.agent.start({
              id: runId,
              cwd,
              bin: process.bin,
              args: process.args,
              ...(spawn.stdin === undefined ? {} : { stdin: spawn.stdin }),
            });
          } catch (error) {
            applyEvent(threadId, run, {
              type: "error",
              message: error instanceof Error ? error.message : String(error),
            });
            settle(threadId, run);
          }
        } finally {
          if (preflights.get(threadId) === reservation) {
            preflights.delete(threadId);
            if (!runs.has(threadId)) patch(threadId, (current) =>
              current.status === "working" ? { ...current, status: "idle" } : current,
            );
          }
        }
      },

      async cancel(threadId: string) {
        if (preflights.delete(threadId) && !runs.has(threadId)) {
          patch(threadId, (current) => ({ ...current, status: "idle" }));
          return;
        }
        const run = runs.get(threadId);
        if (!run) return;
        if (run.abort) {
          run.abort();
        } else {
          try {
            await deps.agent.cancel({ id: run.runId });
          } catch (error) {
            console.error(`kodade: KödChat cancel failed (${threadId}):`, error);
          }
        }
        appendEntry(threadId, { kind: "error", id: newId(), message: "Stopped." });
        if (run.abort) settle(threadId, run);
      },

      async removeThread(threadId: string) {
        preflights.delete(threadId);
        const handle = pending.get(threadId);
        if (handle) {
          clearTimer(handle);
          pending.delete(threadId);
        }
        const run = runs.get(threadId);
        if (run) {
          runs.delete(threadId);
          runByRunId.delete(run.runId);
          if (run.abort) {
            run.abort();
          } else {
            try {
              await deps.agent.cancel({ id: run.runId });
            } catch {
            }
          }
        }
        turns.delete(threadId);
        set((state) => {
          const threads = { ...state.threads };
          const loaded = { ...state.loaded };
          delete threads[threadId];
          delete loaded[threadId];
          return { threads, loaded };
        });
        try {
          await deps.storage.deleteDoc(chatDocName(threadId));
        } catch (error) {
          console.error(`kodade: KödChat transcript delete failed (${threadId}):`, error);
        }
      },

      async flush(threadId: string) {
        const handle = pending.get(threadId);
        if (handle) {
          clearTimer(handle);
          pending.delete(threadId);
        }
        await persistNow(threadId);
      },
    };

    async function streamOllama(input: {
      threadId: string;
      run: Run;
      runtime: OllamaChatRuntime;
      model: string;
      controller: AbortController;
      memoryContext: string | null;
      ambient: string | null;
    }) {
      const thread = get().threads[input.threadId];
      if (!thread) return;
      const history: ChatMessage[] = thread.entries
        .filter((entry): entry is Extract<ChatEntry, { kind: "message" }> => entry.kind === "message")
        .filter((entry) => (entry.conversationId ?? 0) === thread.conversationId)
        .filter((entry) => entry.role === "user" || entry.role === "assistant")
        .map((entry) => ({ role: entry.role, content: entry.text }));
      const ambient = input.ambient?.trim() ?? "";
      const systemContent = [ambient, input.memoryContext ?? ""]
        .filter((part) => part.length > 0)
        .join("\n\n");
      const messages: ChatMessage[] = systemContent
        ? [{ role: "system", content: systemContent }, ...history]
        : history;
      try {
        for await (const delta of input.runtime.chat({
          model: input.model,
          messages,
          signal: input.controller.signal,
        })) {
          if (runs.get(input.threadId)?.runId !== input.run.runId) return;
          if (delta.reasoning) {
            applyEvent(input.threadId, input.run, {
              type: "thinking-delta",
              messageId: `ollama-thinking-${input.run.runId}`,
              text: delta.reasoning,
            });
          }
          if (delta.content) {
            applyEvent(input.threadId, input.run, {
              type: "message-delta",
              messageId: `ollama-message-${input.run.runId}`,
              text: delta.content,
            });
          }
        }
      } catch (error) {
        if (!input.controller.signal.aborted && runs.get(input.threadId)?.runId === input.run.runId) {
          applyEvent(input.threadId, input.run, {
            type: "error",
            message: error instanceof Error ? error.message : String(error),
          });
        }
      } finally {
        if (runs.get(input.threadId)?.runId === input.run.runId) settle(input.threadId, input.run);
      }
    }

    function providerFor(providerId: string): Provider | undefined {
      return providers.find((provider) => provider.id === providerId);
    }

    function supportsSpeed(providerId: string, speed: ChatSpeed): boolean {
      return (
        speed === DEFAULT_CHAT_SPEED ||
        !!providerFor(providerId)?.stream?.speedArgs?.[speed]
      );
    }
  });

  return store;
}
