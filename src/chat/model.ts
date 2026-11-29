import type { ToolCall } from "../local/toolcall";
import type { ToolOutcome } from "../local/tools";
import type { AgentPlanItem } from "../agents/contract";
import {
  DEFAULT_ACCESS_LEVEL,
  DEFAULT_CHAT_SPEED,
  type ChatAccessLevel,
  type ChatSpeed,
} from "../providers/catalog";

export type ChatEntry =
  | {
      kind: "message";
      id: string;
      role: "user" | "assistant";
      text: string;
      conversationId?: number;
      streaming?: boolean;
      providerMessageId?: string;
    }
  | {
      kind: "thinking";
      id: string;
      text: string;
      providerMessageId?: string;
    }
  | {
      kind: "tool";
      id: string;
      call: ToolCall;
      outcome: ToolOutcome | null;
      providerCallId?: string;
    }
  | { kind: "plan"; id: string; items: AgentPlanItem[] }
  | {
      kind: "error";
      id: string;
      message: string;
      auth?: boolean;
    };

export type ChatThreadStatus = "idle" | "working" | "detached" | "error";

export type ChatReviewTarget = {
  threadId: string;
  executionRoot: string;
  baselineSha: string | null;
  branch: string | null;
  sharedCheckout: boolean;
  pullRequest: number | null;
  selectedWorktreeRoot: string | null;
};

export type ChatThread = {
  id: string;
  projectId: string;
  providerId: string;
  title: string;
  entries: ChatEntry[];
  resumeId: string | null;
  conversationId: number;
  model: string | null;
  access: ChatAccessLevel;
  thinking: string | null;
  speed: ChatSpeed;
  status: ChatThreadStatus;
  needsLogin: boolean;
  reviewTarget?: ChatReviewTarget;
  updatedAt: number;
};

export const CHAT_DOC_VERSION = 1;

export type PersistedChatThread = {
  version: number;
  id: string;
  projectId: string;
  providerId: string;
  title: string;
  resumeId: string | null;
  conversationId: number;
  model: string | null;
  access: ChatAccessLevel;
  thinking: string | null;
  speed: ChatSpeed;
  reviewTarget?: ChatReviewTarget;
  entries: ChatEntry[];
  updatedAt: number;
};

export function chatDocName(threadId: string): string {
  return `chats/${threadId}.json`;
}

export const MAX_THREAD_ENTRIES = 2_000;

export const DEFAULT_TITLE = "New chat";

const TITLE_STOPWORDS = new Set([
  "a", "an", "the", "this", "that", "these", "those", "there", "here",
  "i", "me", "my", "we", "us", "our", "you", "your", "it", "its",
  "is", "are", "was", "were", "be", "been", "am", "do", "does", "did",
  "have", "has", "had", "can", "could", "would", "should", "will",
  "shall", "may", "might", "must", "to", "of", "in", "on", "at", "for",
  "with", "from", "about", "into", "and", "or", "but", "so", "if",
  "then", "how", "what", "when", "where", "why", "who", "which",
  "please", "help", "want", "need", "like", "just", "some", "any",
  "get", "got", "let", "lets", "make", "sure", "fix", "try", "trying",
  "hi", "hey", "hello", "thanks", "thank", "ok", "okay",
]);

export function titleFromMessage(text: string): string {
  const line = text.trim().split(/\r?\n/).find((entry) => entry.trim().length > 0) ?? "";
  const words = line
    .replace(/[`*_~#>\[\]|(){}"]/g, " ")
    .split(/\s+/)
    .map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter((word) => word.length > 0 && !TITLE_STOPWORDS.has(word.toLowerCase()));
  const title = words.slice(0, 3).join(" ");
  if (!title) return DEFAULT_TITLE;
  return title.length > 60 ? `${title.slice(0, 57)}…` : title;
}

export function newThread(
  id: string,
  projectId: string,
  providerId: string,
  now: number,
): ChatThread {
  return {
    id,
    projectId,
    providerId,
    title: DEFAULT_TITLE,
    entries: [],
    resumeId: null,
    conversationId: 0,
    model: null,
    access: DEFAULT_ACCESS_LEVEL,
    thinking: null,
    speed: DEFAULT_CHAT_SPEED,
    status: "idle",
    needsLogin: false,
    updatedAt: now,
  };
}

export function toPersistedThread(thread: ChatThread): PersistedChatThread {
  return {
    version: CHAT_DOC_VERSION,
    id: thread.id,
    projectId: thread.projectId,
    providerId: thread.providerId,
    title: thread.title,
    resumeId: thread.resumeId,
    conversationId: thread.conversationId,
    model: thread.model,
    access: thread.access,
    thinking: thread.thinking,
    speed: thread.speed,
    ...(thread.reviewTarget ? { reviewTarget: thread.reviewTarget } : {}),
    entries: thread.entries
      .slice(-MAX_THREAD_ENTRIES)
      .map((entry) =>
        entry.kind === "message" && entry.streaming
          ? {
              kind: "message" as const,
              id: entry.id,
              role: entry.role,
              text: entry.text,
              conversationId: entry.conversationId,
              providerMessageId: entry.providerMessageId,
            }
          : entry,
      ),
    updatedAt: thread.updatedAt,
  };
}

export function parsePersistedThread(raw: string): PersistedChatThread | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const doc = value as Record<string, unknown>;
  if (doc.version !== CHAT_DOC_VERSION) return null;
  if (typeof doc.id !== "string" || typeof doc.projectId !== "string") return null;
  const conversationId =
    typeof doc.conversationId === "number" &&
    Number.isSafeInteger(doc.conversationId) &&
    doc.conversationId >= 0
      ? doc.conversationId
      : 0;
  const entries = Array.isArray(doc.entries)
    ? doc.entries
        .map((entry) => parseEntry(entry, conversationId))
        .filter((entry): entry is ChatEntry => !!entry)
    : [];
  return {
    version: CHAT_DOC_VERSION,
    id: doc.id,
    projectId: doc.projectId,
    providerId: typeof doc.providerId === "string" ? doc.providerId : "claude",
    title: typeof doc.title === "string" ? doc.title : DEFAULT_TITLE,
    resumeId: typeof doc.resumeId === "string" ? doc.resumeId : null,
    conversationId,
    model: typeof doc.model === "string" ? doc.model : null,
    access:
      doc.access === "plan" || doc.access === "standard" || doc.access === "full"
        ? doc.access
        : DEFAULT_ACCESS_LEVEL,
    thinking: typeof doc.thinking === "string" ? doc.thinking : null,
    speed: doc.speed === "fast" ? "fast" : DEFAULT_CHAT_SPEED,
    reviewTarget: parseReviewTarget(doc.reviewTarget, doc.id),
    entries: entries.slice(-MAX_THREAD_ENTRIES),
    updatedAt: typeof doc.updatedAt === "number" ? doc.updatedAt : 0,
  };
}

function parseReviewTarget(value: unknown, fallbackThreadId: string): ChatReviewTarget | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const target = value as Record<string, unknown>;
  if (typeof target.executionRoot !== "string" || target.executionRoot.length === 0) {
    return undefined;
  }
  return {
    executionRoot: target.executionRoot,
    threadId: typeof target.threadId === "string" ? target.threadId : fallbackThreadId,
    baselineSha: typeof target.baselineSha === "string" ? target.baselineSha : null,
    branch: typeof target.branch === "string" ? target.branch : null,
    sharedCheckout: target.sharedCheckout !== false,
    pullRequest:
      typeof target.pullRequest === "number" && Number.isSafeInteger(target.pullRequest)
        ? target.pullRequest
        : null,
    selectedWorktreeRoot:
      typeof target.selectedWorktreeRoot === "string" ? target.selectedWorktreeRoot : null,
  };
}

function parseEntry(value: unknown, fallbackConversationId = 0): ChatEntry | null {
  if (typeof value !== "object" || value === null) return null;
  const entry = value as Record<string, unknown>;
  const id = typeof entry.id === "string" ? entry.id : null;
  if (!id) return null;
  if (entry.kind === "message") {
    const role = entry.role === "user" || entry.role === "assistant" ? entry.role : null;
    if (!role || typeof entry.text !== "string") return null;
    const conversationId =
      typeof entry.conversationId === "number" &&
      Number.isSafeInteger(entry.conversationId) &&
      entry.conversationId >= 0
        ? entry.conversationId
        : fallbackConversationId;
    return {
      kind: "message",
      id,
      role,
      text: entry.text,
      conversationId,
      ...(typeof entry.providerMessageId === "string"
        ? { providerMessageId: entry.providerMessageId }
        : {}),
    };
  }
  if (entry.kind === "thinking") {
    return typeof entry.text === "string"
      ? {
          kind: "thinking",
          id,
          text: entry.text,
          ...(typeof entry.providerMessageId === "string"
            ? { providerMessageId: entry.providerMessageId }
            : {}),
        }
      : null;
  }
  if (entry.kind === "tool") {
    const call = entry.call as ToolCall | undefined;
    if (!call || typeof call.tool !== "string") return null;
    return {
      kind: "tool",
      id,
      call: { tool: call.tool, args: (call.args ?? {}) as Record<string, unknown> },
      outcome: (entry.outcome as ToolOutcome | null) ?? null,
      ...(typeof entry.providerCallId === "string"
        ? { providerCallId: entry.providerCallId }
        : {}),
    };
  }
  if (entry.kind === "plan") {
    return Array.isArray(entry.items)
      ? { kind: "plan", id, items: entry.items as AgentPlanItem[] }
      : null;
  }
  if (entry.kind === "error") {
    return typeof entry.message === "string"
      ? {
          kind: "error",
          id,
          message: entry.message,
          ...(entry.auth === true ? { auth: true } : {}),
        }
      : null;
  }
  return null;
}
