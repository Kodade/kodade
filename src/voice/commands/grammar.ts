export type VoiceCommand =
  | { kind: "new-session" }
  | { kind: "switch-terminal"; index: number }
  | { kind: "next-terminal" }
  | { kind: "prev-terminal" }
  | { kind: "send" }
  | { kind: "cancel" }
  | { kind: "discard" };

export type CommandContext = {
  sessionCount?: number;
};

export type CommandParse =
  | { type: "command"; command: VoiceCommand }
  | { type: "dictation" };

export function isSubmittingCommand(command: VoiceCommand): boolean {
  return command.kind === "send";
}

export function isAbortCommand(command: VoiceCommand): boolean {
  return command.kind === "cancel" || command.kind === "discard";
}

export function commandLabel(command: VoiceCommand): string {
  switch (command.kind) {
    case "new-session":
      return "New terminal";
    case "switch-terminal":
      return `Switch to terminal ${command.index}`;
    case "next-terminal":
      return "Next terminal";
    case "prev-terminal":
      return "Previous terminal";
    case "send":
      return "Send to terminal";
    case "cancel":
      return "Cancel";
    case "discard":
      return "Discard";
  }
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
};

function normalize(transcript: string): string {
  return transcript
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function toIndex(token: string): number | null {
  if (/^\d+$/.test(token)) {
    const n = Number.parseInt(token, 10);
    return Number.isSafeInteger(n) ? n : null;
  }
  return NUMBER_WORDS[token] ?? null;
}

function command(command: VoiceCommand): CommandParse {
  return { type: "command", command };
}

export function parseVoiceCommand(
  transcript: string,
  _context: CommandContext = {},
): CommandParse {
  const text = normalize(transcript);
  if (!text) return { type: "dictation" };

  if (/^(?:new|create) (?:session|terminal|tab)$/.test(text)) {
    return command({ kind: "new-session" });
  }

  const switchMatch = text.match(
    /^(?:switch to |go to |focus |jump to )?(?:terminal|session|tab) (\w+)$/,
  );
  if (switchMatch) {
    const index = toIndex(switchMatch[1]);
    if (index !== null && index >= 1) {
      return command({ kind: "switch-terminal", index });
    }
  }

  if (/^next (?:terminal|session|tab)$/.test(text)) {
    return command({ kind: "next-terminal" });
  }
  if (/^(?:previous|prev) (?:terminal|session|tab)$/.test(text)) {
    return command({ kind: "prev-terminal" });
  }

  if (/^(?:send|send it|submit|run it)$/.test(text)) {
    return command({ kind: "send" });
  }

  if (/^(?:cancel|cancel that|never mind|nevermind)$/.test(text)) {
    return command({ kind: "cancel" });
  }
  if (/^(?:discard|discard that|scratch that)$/.test(text)) {
    return command({ kind: "discard" });
  }

  return { type: "dictation" };
}

export const COMMAND_REFERENCE: { example: string; effect: string }[] = [
  { example: "new terminal", effect: "Open a new terminal session" },
  { example: "terminal 2", effect: "Switch to terminal 2" },
  { example: "next terminal", effect: "Switch to the next terminal" },
  { example: "previous terminal", effect: "Switch to the previous terminal" },
  { example: "send", effect: "Submit the focused terminal (always confirmed)" },
  { example: "cancel", effect: "Dismiss without doing anything" },
];
