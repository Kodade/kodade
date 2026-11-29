import {
  DEFAULT_ACCESS_LEVEL,
  thinkingLevelsFor,
  type Provider,
  type ProviderStream,
} from "../providers/catalog";
import type { AgentRunRequest, AgentSpawn, AgentStreamEvent } from "./contract";
import { encodeClaudeUserMessage } from "./claude-input";

const SESSION_TOKEN = "{session}";
const MODEL_TOKEN = "{model}";
const LEVEL_TOKEN = "{level}";
const PROMPT_TOKEN = "{prompt}";

const AMBIENT_OPEN = "<kodade-harness>";
const AMBIENT_CLOSE = "</kodade-harness>";

function fill(arg: string, token: string, value: string): string {
  return arg.replace(token, () => value);
}

function tomlString(value: string): string {
  const escaped = value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, (char) =>
      `\\u${char.charCodeAt(0).toString(16).padStart(4, "0").toUpperCase()}`,
    );
  return `"${escaped}"`;
}

function ambientFor(request: AgentRunRequest): string | null {
  const trimmed = request.ambient?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

export function promptWithAmbient(
  stream: ProviderStream,
  request: AgentRunRequest,
): string {
  const ambient = ambientFor(request);
  if (
    ambient === null ||
    stream.systemPrompt?.via !== "stdin-preamble" ||
    request.resumeId
  ) {
    return request.prompt;
  }
  return `${AMBIENT_OPEN}\n${ambient}\n${AMBIENT_CLOSE}\n\n${request.prompt}`;
}

export function buildAgentArgs(
  stream: ProviderStream,
  request: AgentRunRequest,
): string[] {
  const args = [...stream.args, ...stream.accessArgs[request.access ?? DEFAULT_ACCESS_LEVEL]];
  if (request.model && stream.modelArgs) {
    args.push(...stream.modelArgs.map((arg) => fill(arg, MODEL_TOKEN, request.model!)));
  }
  if (
    request.thinking &&
    stream.thinkingArgs &&
    thinkingLevelsFor(stream, request.model ?? null).some(
      (level) => level.id === request.thinking,
    )
  ) {
    args.push(
      ...stream.thinkingArgs.map((arg) => fill(arg, LEVEL_TOKEN, request.thinking!)),
    );
  }
  const speedArgs = request.speed ? stream.speedArgs?.[request.speed] : undefined;
  if (speedArgs) args.push(...speedArgs);
  const ambient = ambientFor(request);
  if (ambient && stream.systemPrompt?.via === "args") {
    const value =
      stream.systemPrompt.encode === "toml-string" ? tomlString(ambient) : ambient;
    args.push(...stream.systemPrompt.args.map((arg) => fill(arg, PROMPT_TOKEN, value)));
  }
  if (request.resumeId && stream.resumeArgs) {
    args.push(
      ...stream.resumeArgs.map((arg) => fill(arg, SESSION_TOKEN, request.resumeId!)),
    );
  }
  if (request.interactive && stream.input) args.push(...stream.input.args);
  return args;
}

export function buildAgentSpawn(
  provider: Provider,
  stream: ProviderStream,
  request: AgentRunRequest,
): AgentSpawn {
  const interactive = request.interactive === true && stream.input !== undefined;
  const prompt = promptWithAmbient(stream, request);
  return {
    bin: provider.bin,
    args: buildAgentArgs(stream, request),
    ...(interactive
      ? { initialInput: encodeClaudeUserMessage(prompt) }
      : { stdin: prompt }),
  };
}

export function parseJsonLine(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    const value: unknown = JSON.parse(trimmed);
    return typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

const AUTH_PATTERNS = [
  /\bnot (?:logged in|authenticated)\b/i,
  /\bplease (?:run )?[`'"]?\w*\s*login\b/i,
  /\brun [`'"]?\w+ login\b/i,
  /\bauthentication (?:failed|required|error)\b/i,
  /\bunauthorized\b/i,
  /\b401\b/,
  /\binvalid api key\b/i,
  /\bapi key\b.*\bmissing\b/i,
  /\bapi key (?:not found|is required|missing)\b/i,
  /\b(?:oauth |access |refresh )?token (?:has )?expired\b/i,
  /\bcredentials? (?:not found|missing|invalid)\b/i,
  /\blogin required\b/i,
  /\bsession (?:has )?expired\b/i,
];

export function looksLikeAuthFailure(message: string): boolean {
  return AUTH_PATTERNS.some((pattern) => pattern.test(message));
}

export function failureEvent(message: string): AgentStreamEvent {
  return looksLikeAuthFailure(message)
    ? { type: "auth-error", message }
    : { type: "error", message };
}

export function endOfRunEvents(
  reportedDone: boolean,
  code: number | null,
  stderr: string,
): AgentStreamEvent[] {
  if (reportedDone) return [];
  const events: AgentStreamEvent[] = [];
  if (code !== 0) {
    const detail = stderr.trim();
    events.push(
      failureEvent(
        detail || `the agent exited with status ${code === null ? "unknown" : code}`,
      ),
    );
  } else if (stderr.trim() && looksLikeAuthFailure(stderr)) {
    events.push({ type: "auth-error", message: stderr.trim() });
  }
  events.push({ type: "done" });
  return events;
}

export const MAX_TOOL_RESULT_CHARS = 8_000;

export function clampToolResult(value: string): string {
  return value.length <= MAX_TOOL_RESULT_CHARS
    ? value
    : `${value.slice(0, MAX_TOOL_RESULT_CHARS)}\n… truncated`;
}

export function contentToText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((part) => {
        if (typeof part === "string") return part;
        if (typeof part === "object" && part !== null) {
          const record = part as Record<string, unknown>;
          if (typeof record.text === "string") return record.text;
          if (typeof record.content === "string") return record.content;
        }
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  if (value === null || value === undefined) return "";
  return JSON.stringify(value);
}
