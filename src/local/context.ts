import type { ChatMessage } from "./backend";

const MESSAGE_OVERHEAD_TOKENS = 4;
const ELISION = "[earlier turns elided]";

export class ContextBudgetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ContextBudgetError";
  }
}

const QUARTERS_PER_TOKEN = 4;
const WORD_QUARTERS = 1;
const SYMBOL_QUARTERS = 2;
const WIDE_QUARTERS = 4;
const ASTRAL_QUARTERS = 8;

function codePointQuarters(codePoint: number): number {
  if (codePoint > 0xffff) return ASTRAL_QUARTERS;
  if (codePoint > 0x7f) return WIDE_QUARTERS;
  const isWordOrSpace =
    (codePoint >= 0x30 && codePoint <= 0x39) ||
    (codePoint >= 0x41 && codePoint <= 0x5a) ||
    (codePoint >= 0x61 && codePoint <= 0x7a) ||
    codePoint === 0x20 ||
    codePoint === 0x0a ||
    codePoint === 0x0d ||
    codePoint === 0x09;
  return isWordOrSpace ? WORD_QUARTERS : SYMBOL_QUARTERS;
}

export function estimateTokens(text: string): number {
  let quarters = 0;
  for (const char of text) quarters += codePointQuarters(char.codePointAt(0)!);
  return Math.ceil(quarters / QUARTERS_PER_TOKEN);
}

function messageTokens(message: ChatMessage): number {
  return MESSAGE_OVERHEAD_TOKENS + estimateTokens(message.content);
}

function totalTokens(messages: readonly ChatMessage[]): number {
  return messages.reduce((total, message) => total + messageTokens(message), 0);
}

export type ContextAssembly = {
  messages: ChatMessage[];
  budgetTokens: number;
  estimatedTokens: number;
  elided: boolean;
  elidedTurns: ChatMessage[];
};

export type ContextOptions = {
  systemPrompt: string;
  memoryContext?: string;
  durableElision?: boolean;
  pinnedGoal: ChatMessage | null;
  turns: readonly ChatMessage[];
  modelContextTokens: number;
  maxTokens: number;
  marginTokens?: number;
};

export function selectOldestCompleteTurns(
  retainedTurns: readonly (readonly ChatMessage[])[],
  elidedMessageCount: number,
): (readonly ChatMessage[])[] {
  const selected: (readonly ChatMessage[])[] = [];
  let coveredMessages = 0;
  for (const turn of retainedTurns) {
    if (coveredMessages >= elidedMessageCount) break;
    selected.push(turn);
    coveredMessages += turn.length;
  }
  return selected;
}

function truncateToTokens(
  value: string,
  availableTokens: number,
): string | null {
  const availableQuarters =
    (availableTokens - MESSAGE_OVERHEAD_TOKENS) * QUARTERS_PER_TOKEN;
  if (availableQuarters <= 0) return null;
  if (estimateTokens(value) * QUARTERS_PER_TOKEN <= availableQuarters) return value;
  const ellipsisQuarters = WIDE_QUARTERS;
  if (availableQuarters <= ellipsisQuarters) return "…";
  let kept = "";
  let quarters = ellipsisQuarters;
  for (const char of value) {
    quarters += codePointQuarters(char.codePointAt(0)!);
    if (quarters > availableQuarters) break;
    kept += char;
  }
  return `${kept.trimEnd()}…`;
}

export function assembleContext(options: ContextOptions): ContextAssembly {
  const margin = options.marginTokens ?? 128;
  const budgetTokens = Math.floor(
    options.modelContextTokens - options.maxTokens - margin,
  );
  if (!Number.isFinite(budgetTokens) || budgetTokens <= 0) {
    throw new ContextBudgetError(
      "model context is smaller than the response reserve",
    );
  }

  const system: ChatMessage = { role: "system", content: options.systemPrompt };
  const pinned = options.pinnedGoal;
  const durableElision = options.durableElision
    ? ({ role: "system", content: ELISION } satisfies ChatMessage)
    : null;
  const required = [
    system,
    ...(durableElision ? [durableElision] : []),
    ...(pinned ? [pinned] : []),
  ];
  const requiredTokens = totalTokens(required);
  if (requiredTokens > budgetTokens) {
    throw new ContextBudgetError(
      `system prompt and pinned user goal need about ${requiredTokens} tokens; budget is ${budgetTokens}`,
    );
  }

  const complete = [...required, ...options.turns];
  const completeTokens = totalTokens(complete);
  const elision: ChatMessage = durableElision ?? {
    role: "system",
    content: ELISION,
  };
  let used = requiredTokens;
  let newest = [...options.turns];
  let elided = false;
  let elidedTurns: ChatMessage[] = [];

  if (completeTokens > budgetTokens) {
    used += durableElision ? 0 : messageTokens(elision);
    if (used > budgetTokens) {
      throw new ContextBudgetError(
        `system prompt, pinned user goal, and elision marker need about ${used} tokens; budget is ${budgetTokens}`,
      );
    }
    newest = [];
    let firstIncluded = options.turns.length;
    for (let index = options.turns.length - 1; index >= 0; index -= 1) {
      const candidate = options.turns[index];
      const cost = messageTokens(candidate);
      if (used + cost > budgetTokens) break;
      newest.unshift(candidate);
      firstIncluded = index;
      used += cost;
    }
    elided = true;
    elidedTurns = options.turns.slice(0, firstIncluded);
  } else {
    used = completeTokens;
  }

  const memory = options.memoryContext
    ? truncateToTokens(options.memoryContext, budgetTokens - used)
    : null;
  const memoryMessage = memory
    ? ({ role: "system", content: memory } satisfies ChatMessage)
    : null;
  const memoryTokens = memoryMessage ? messageTokens(memoryMessage) : 0;
  const mandatory = [
    system,
    ...(memoryMessage ? [memoryMessage] : []),
    ...(durableElision ? [durableElision] : []),
    ...(pinned ? [pinned] : []),
  ];

  return {
    messages: [
      ...mandatory,
      ...(elided && !durableElision ? [elision] : []),
      ...newest,
    ],
    budgetTokens,
    estimatedTokens: used + memoryTokens,
    elided,
    elidedTurns,
  };
}
