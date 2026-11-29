import type { Vocabulary } from "../vocabulary/types";
import { EMPTY_VOCABULARY } from "../vocabulary/types";

export type CleanupProvider = "generic" | "claude" | "codex" | "grok";

export type CleanupOptions = {
  vocabulary?: Vocabulary;
  provider?: CleanupProvider;
};

type ProviderPreset = { slashCommands: boolean };

const PROVIDER_PRESETS: Record<CleanupProvider, ProviderPreset> = {
  claude: { slashCommands: true },
  codex: { slashCommands: true },
  grok: { slashCommands: true },
  generic: { slashCommands: false },
};

function normalizeWhitespace(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .trim();
}

const CORRECTION_CUES = [
  "no wait",
  "wait no",
  "scratch that",
  "actually no",
  "i mean",
];

const LEADING_DETERMINERS = new Set([
  "the", "a", "an", "this", "that", "these", "those",
  "my", "your", "our", "his", "her", "its", "their",
]);

function findCueIndex(text: string, cue: string): number {
  const pattern = new RegExp(`\\b${escapeRegExp(cue)}\\b`, "gi");
  for (;;) {
    const match = pattern.exec(text);
    if (!match) return -1;
    const before = text.slice(0, match.index);
    const precedingWord = /([A-Za-z']+)\s*$/.exec(before)?.[1]?.toLowerCase();
    if (!precedingWord || !LEADING_DETERMINERS.has(precedingWord)) {
      return match.index;
    }
  }
}

function collapseSelfCorrections(text: string): string {
  let result = text;
  for (;;) {
    let earliest = -1;
    let cueLength = 0;
    for (const cue of CORRECTION_CUES) {
      const index = findCueIndex(result, cue);
      if (index !== -1 && (earliest === -1 || index < earliest)) {
        earliest = index;
        cueLength = cue.length;
      }
    }
    if (earliest === -1) break;
    const before = result.slice(0, earliest);
    const boundary = Math.max(
      before.lastIndexOf("."),
      before.lastIndexOf("!"),
      before.lastIndexOf("?"),
      before.lastIndexOf("\n"),
    );
    const head = boundary === -1 ? "" : result.slice(0, boundary + 1);
    const tail = result.slice(earliest + cueLength);
    result = `${head} ${tail}`.replace(/[ \t]+/g, " ");
  }
  return result.trim();
}

const FILLER_WORDS = [
  "um", "uh", "uhm", "erm", "ah", "hmm",
  "basically", "literally",
];
const FILLER_PHRASES = ["you know", "sort of", "kind of"];

function stripFillers(text: string): string {
  let result = text;
  for (const phrase of FILLER_PHRASES) {
    result = result.replace(
      new RegExp(`\\b${escapeRegExp(phrase)}\\b`, "gi"),
      " ",
    );
  }
  const wordPattern = new RegExp(`\\b(?:${FILLER_WORDS.join("|")})\\b`, "gi");
  result = result.replace(wordPattern, " ");
  result = result.replace(/^\s*actually\b[,]?\s*/i, "");
  return result.replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").trim();
}

function expandSlashCommands(text: string): string {
  return text.replace(/(^|\n)\s*slash\s+([a-z][a-z0-9-]*)/gi, (_m, lead, cmd) => {
    return `${lead}/${cmd.toLowerCase()}`;
  });
}

const SPOKEN_CONNECTORS = new Set(["dot", "point", "underscore", "dash", "hyphen"]);

function identifierComponents(term: string): string[] {
  return term
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[\s._/\\-]+/)
    .map((part) => part.toLowerCase())
    .filter(Boolean);
}

type Token = { text: string; isWord: boolean };

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  const pattern = /[A-Za-z0-9]+|[^A-Za-z0-9]+/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    tokens.push({ text: match[0], isWord: /[A-Za-z0-9]/.test(match[0][0]) });
  }
  return tokens;
}

function repairIdentifiers(text: string, vocabulary: Vocabulary): string {
  const terms = vocabulary.terms
    .map((term) => ({ term, components: identifierComponents(term) }))
    .filter((entry) => entry.components.length >= 2)
    .sort((a, b) => b.components.length - a.components.length);
  if (terms.length === 0) return text;

  const tokens = tokenize(text);
  const wordIndices: number[] = [];
  tokens.forEach((token, index) => {
    if (token.isWord) wordIndices.push(index);
  });

  const replaced = new Array<boolean>(tokens.length).fill(false);
  const output: (string | null)[] = tokens.map((token) => token.text);

  for (let w = 0; w < wordIndices.length; w++) {
    const startToken = wordIndices[w];
    if (replaced[startToken]) continue;
    for (const { term, components } of terms) {
      const span = matchComponents(tokens, wordIndices, w, components);
      if (!span) continue;
      output[span.startToken] = term;
      for (let t = span.startToken + 1; t <= span.endToken; t++) output[t] = "";
      for (let t = span.startToken; t <= span.endToken; t++) replaced[t] = true;
      w = span.endWordIndex;
      break;
    }
  }

  return output.filter((part) => part !== null).join("");
}

function matchComponents(
  tokens: Token[],
  wordIndices: number[],
  startWord: number,
  components: string[],
): { startToken: number; endToken: number; endWordIndex: number } | null {
  let ci = 0;
  let wi = startWord;
  let lastMatchedWordIndex = -1;
  while (ci < components.length && wi < wordIndices.length) {
    const tokenIndex = wordIndices[wi];
    const word = tokens[tokenIndex].text.toLowerCase();
    if (word === components[ci]) {
      ci++;
      lastMatchedWordIndex = wi;
      wi++;
    } else if (ci > 0 && SPOKEN_CONNECTORS.has(word)) {
      wi++;
    } else {
      return null;
    }
  }
  if (ci < components.length || lastMatchedWordIndex === -1) return null;
  return {
    startToken: wordIndices[startWord],
    endToken: wordIndices[lastMatchedWordIndex],
    endWordIndex: lastMatchedWordIndex,
  };
}

const DICTATION_MAP: [string, string][] = [
  ["new paragraph", "\n\n"],
  ["new line", "\n"],
  ["newline", "\n"],
  ["exclamation point", "!"],
  ["exclamation mark", "!"],
  ["question mark", "?"],
  ["full stop", "."],
  ["open parenthesis", "("],
  ["close parenthesis", ")"],
  ["left paren", "("],
  ["right paren", ")"],
  ["open paren", "("],
  ["close paren", ")"],
  ["open bracket", "["],
  ["close bracket", "]"],
  ["left bracket", "["],
  ["right bracket", "]"],
  ["open brace", "{"],
  ["close brace", "}"],
  ["open curly", "{"],
  ["close curly", "}"],
  ["open angle", "<"],
  ["close angle", ">"],
  ["double quote", '"'],
  ["single quote", "'"],
  ["at sign", "@"],
  ["hash sign", "#"],
  ["pound sign", "#"],
  ["dollar sign", "$"],
  ["percent sign", "%"],
  ["equals sign", "="],
  ["plus sign", "+"],
  ["vertical bar", "|"],
  ["backtick", "`"],
  ["ampersand", "&"],
  ["asterisk", "*"],
  ["backslash", "\\"],
  ["caret", "^"],
  ["period", "."],
  ["comma", ","],
];

function applyDictationCommands(text: string): string {
  let result = text;
  for (const [phrase, symbol] of DICTATION_MAP) {
    const boundary = /[a-z]$/i.test(phrase) ? "\\b" : "";
    result = result.replace(
      new RegExp(`\\b${escapeRegExp(phrase)}${boundary}`, "gi"),
      symbol,
    );
  }
  return result;
}

function tidyPunctuationAndCasing(text: string): string {
  let result = text
    .replace(/[ \t]+/g, " ")
    .replace(/ +([,.!?;:)\]}])/g, "$1")
    .replace(/([(\[{]) +/g, "$1")
    .replace(/ *\n */g, "\n")
    .trim();

  result = result.replace(
    /(^|[.!?]\s+|\n\s*)([a-z][A-Za-z0-9]*)/g,
    (_match, lead: string, word: string) => {
      if (/[A-Z]/.test(word)) return `${lead}${word}`;
      return `${lead}${word.charAt(0).toUpperCase()}${word.slice(1)}`;
    },
  );
  return result;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function cleanTranscript(raw: string, options: CleanupOptions = {}): string {
  const vocabulary = options.vocabulary ?? EMPTY_VOCABULARY;
  const preset = PROVIDER_PRESETS[options.provider ?? "generic"];

  let text = normalizeWhitespace(raw);
  if (!text) return "";
  text = collapseSelfCorrections(text);
  text = stripFillers(text);
  if (preset.slashCommands) text = expandSlashCommands(text);
  text = repairIdentifiers(text, vocabulary);
  text = applyDictationCommands(text);
  text = tidyPunctuationAndCasing(text);
  return text;
}
