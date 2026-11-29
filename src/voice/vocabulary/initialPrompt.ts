import type { Vocabulary } from "./types";

export const DEFAULT_PROMPT_MAX_CHARS = 600;

const LEAD_IN = "Technical terms: ";

export function buildInitialPrompt(
  vocabulary: Vocabulary,
  maxChars: number = DEFAULT_PROMPT_MAX_CHARS,
): string | null {
  const terms = vocabulary.terms.map((term) => term.trim()).filter(Boolean);
  if (terms.length === 0) return null;

  const budget = Math.max(0, maxChars - LEAD_IN.length);
  const kept: string[] = [];
  let used = 0;
  for (const term of terms) {
    const addition = kept.length === 0 ? term.length : term.length + 2;
    if (used + addition > budget) break;
    kept.push(term);
    used += addition;
  }
  if (kept.length === 0) return null;

  return `${LEAD_IN}${kept.join(", ")}.`;
}
