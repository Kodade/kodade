export const DEFAULT_AMBIENT_PROMPT =
  "You are running inside Ködade, a native agentic development environment " +
  "for vibe coding and agentic engineering. Your output renders in Ködade's " +
  "chat and terminal panes. Be concise and token-lean: answer directly, skip " +
  "preamble and restated context. Project instruction files and the user's " +
  "own guidance always take precedence over this note.";

export const MAX_AMBIENT_PROMPT_LENGTH = 4_000;

export function ambientPrompt(override?: string | null): string {
  const trimmed = override?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : DEFAULT_AMBIENT_PROMPT;
}

export function ambientPromptFor(
  enabled: boolean,
  override?: string | null,
): string | null {
  return enabled ? ambientPrompt(override) : null;
}

export function normalizeAmbientOverride(
  value: string | null | undefined,
): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  return trimmed.slice(0, MAX_AMBIENT_PROMPT_LENGTH);
}
