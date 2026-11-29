import claudeToolTurn from "./claude-tool-turn.jsonl?raw";
import codexCollaborationTurn from "./codex-collaboration-turn.jsonl?raw";
import codexToolTurn from "./codex-tool-turn.jsonl?raw";
import grokToolTurn from "./grok-tool-turn.jsonl?raw";
import openCodeToolTurn from "./opencode-tool-turn.jsonl?raw";

function lines(text: string): string[] {
  return text.split("\n").filter((line) => line.trim().length > 0);
}

export const CLAUDE_TOOL_TURN = lines(claudeToolTurn);
export const CODEX_TOOL_TURN = lines(codexToolTurn);
export const CODEX_COLLABORATION_TURN = lines(codexCollaborationTurn);
export const GROK_TOOL_TURN = lines(grokToolTurn);
export const OPENCODE_TOOL_TURN = lines(openCodeToolTurn);
