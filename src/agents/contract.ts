import type { ChatAccessLevel, ChatSpeed } from "../providers/catalog";
import type { ChatMessage, TokenUsage } from "../inference/backend";
import type { ToolCall } from "../local/toolcall";
import type { ToolOutcome } from "../local/tools";
import type { ClaudePermissionRequest } from "./claude-input";

export type AgentPlanItem = {
  text: string;
  status: "pending" | "in-progress" | "completed";
};

export type AgentStreamEvent =
  | { type: "session"; sessionId: string }
  | { type: "message-delta"; messageId: string; text: string }
  | { type: "message-complete"; messageId: string; message: ChatMessage }
  | { type: "thinking-delta"; messageId: string; text: string }
  | { type: "thinking-complete"; messageId: string; text: string }
  | { type: "plan"; items: AgentPlanItem[] }
  | { type: "tool-call-started"; callId: string; call: ToolCall }
  | { type: "tool-call-completed"; callId: string; outcome: ToolOutcome }
  | { type: "permission-request"; request: ClaudePermissionRequest }
  | { type: "tool-denied"; tool: string; detail: string | null }
  | { type: "auth-error"; message: string }
  | { type: "error"; message: string }
  | { type: "done"; finishReason?: string; usage?: TokenUsage };

export type AgentRunRequest = {
  prompt: string;
  cwd: string;
  resumeId?: string | null;
  model?: string | null;
  access?: ChatAccessLevel | null;
  thinking?: string | null;
  speed?: ChatSpeed | null;
  ambient?: string | null;
  interactive?: boolean;
};

export type AgentSpawn = {
  bin: string;
  args: string[];
  stdin?: string;
  initialInput?: string;
};

export interface AgentStreamParser {
  line(raw: string): AgentStreamEvent[];
  seedMessageId?(messageId: string): void;
  end(code: number | null, stderr: string): AgentStreamEvent[];
}

export type AgentStreamParserOptions = {
  providerResultIsTerminal?: boolean;
};

export interface AgentStreamAdapter {
  readonly id: string;
  spawn(request: AgentRunRequest): AgentSpawn;
  createParser(options?: AgentStreamParserOptions): AgentStreamParser;
}
