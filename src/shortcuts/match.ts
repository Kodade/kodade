import { BINDINGS, comboFor, type ActionId } from "./bindings";

type ParsedCombo = {
  mod: boolean;
  alt: boolean;
  ctrl: boolean;
  shift: boolean;
  key: string;
  valid: boolean;
};

const MODIFIER_TOKENS = new Set(["Mod", "Alt", "Ctrl", "Shift"]);

function normalizeKey(key: string): string {
  return key.length === 1 ? key.toLowerCase() : key;
}

const KEY_CODES: Record<string, string> = {
  "]": "BracketRight",
  "[": "BracketLeft",
};

const CANONICAL_KEYS_BY_CODE: Record<string, string> = Object.fromEntries(
  Object.entries(KEY_CODES).map(([key, code]) => [code, key]),
);

export function canonicalKeyForCode(code: string): string | null {
  return CANONICAL_KEYS_BY_CODE[code] ?? null;
}

export function parseCombo(combo: string): ParsedCombo {
  const parts = combo.split("-");
  const rawKey = parts.pop() ?? "";
  const mods = new Set(parts);
  return {
    mod: mods.has("Mod"),
    alt: mods.has("Alt"),
    ctrl: mods.has("Ctrl"),
    shift: mods.has("Shift"),
    key: normalizeKey(rawKey),
    valid:
      rawKey.length > 0 &&
      !/\s/.test(rawKey) &&
      !MODIFIER_TOKENS.has(rawKey) &&
      parts.every((part) => MODIFIER_TOKENS.has(part)) &&
      mods.size === parts.length,
  };
}

export function comboSignature(combo: string): string | null {
  const parsed = parseCombo(combo);
  if (!parsed.valid || !parsed.key) return null;
  return [parsed.mod, parsed.alt, parsed.ctrl, parsed.shift, parsed.key].join(":");
}

export type KeyEventLike = {
  key: string;
  code?: string;
  repeat?: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
};

export function eventMatchesCombo(
  e: KeyEventLike,
  parsed: ParsedCombo,
  isMac: boolean,
): boolean {
  const modActive = isMac ? e.metaKey : e.ctrlKey;
  const needMeta = isMac ? parsed.mod : false;
  const needCtrl = isMac ? parsed.ctrl : parsed.mod || parsed.ctrl;

  if (e.metaKey !== needMeta) return false;
  if (e.ctrlKey !== needCtrl) return false;
  if (e.altKey !== parsed.alt) return false;
  if (e.shiftKey !== parsed.shift) return false;
  if (parsed.mod && !modActive) return false;

  if (normalizeKey(e.key) === parsed.key) return true;
  return canonicalKeyForCode(e.code ?? "") === parsed.key;
}

export function isAppChord(combo: string): boolean {
  const parsed = parseCombo(combo);
  return parsed.valid && parsed.mod;
}

export function matchEvent(
  e: KeyEventLike,
  opts: { isMac: boolean; terminalFocused: boolean },
): ActionId | null {
  if (e.repeat) return null;
  for (const binding of BINDINGS) {
    const combo = comboFor(binding.id);
    if (opts.terminalFocused && !isAppChord(combo)) continue;
    const parsed = parseCombo(combo);
    if (parsed.valid && eventMatchesCombo(e, parsed, opts.isMac)) {
      return binding.id;
    }
  }
  return null;
}
