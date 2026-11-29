export type AnsiPalette = {
  black: string;
  red: string;
  green: string;
  yellow: string;
  blue: string;
  magenta: string;
  cyan: string;
  white: string;
  brightBlack: string;
  brightRed: string;
  brightGreen: string;
  brightYellow: string;
  brightBlue: string;
  brightMagenta: string;
  brightCyan: string;
  brightWhite: string;
};

export type UiTokens = {
  bg: string;
  surface: string;
  surfaceHover: string;
  border: string;
  text: string;
  textDim: string;
  accent: string;
  accentText: string;
};

export type ChromeTokens = {
  radiusSm: string;
  radiusMd: string;
  radiusLg: string;
  radiusXl: string;
};

export type TerminalTokens = {
  background: string;
  foreground: string;
  cursor: string;
  selection: string;
  ansi: AnsiPalette;
};

export type SyntaxTokens = {
  comment: string;
  commentItalic?: boolean;
  keyword: string;
  string: string;
  number: string;
  functionName: string;
  typeName: string;
  variable: string;
  propertyName: string;
  attributeName: string;
  tagName: string;
  operator: string;
  punctuation: string;
  constant: string;
  heading: string;
  link: string;
  invalid: string;
};

export type Theme = {
  id: string;
  name: string;
  appearance: "dark" | "light";
  ui: UiTokens;
  chrome: ChromeTokens;
  terminal: TerminalTokens;
  syntax: SyntaxTokens;
};

export const UI_KEYS = [
  "bg",
  "surface",
  "surfaceHover",
  "border",
  "text",
  "textDim",
  "accent",
  "accentText",
] as const satisfies readonly (keyof UiTokens)[];

export const CHROME_KEYS = [
  "radiusSm",
  "radiusMd",
  "radiusLg",
  "radiusXl",
] as const satisfies readonly (keyof ChromeTokens)[];

export const ANSI_KEYS = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
  "brightBlack",
  "brightRed",
  "brightGreen",
  "brightYellow",
  "brightBlue",
  "brightMagenta",
  "brightCyan",
  "brightWhite",
] as const satisfies readonly (keyof AnsiPalette)[];

export const TERMINAL_KEYS = [
  "background",
  "foreground",
  "cursor",
  "selection",
] as const satisfies readonly (keyof Omit<TerminalTokens, "ansi">)[];

export const SYNTAX_KEYS = [
  "comment",
  "keyword",
  "string",
  "number",
  "functionName",
  "typeName",
  "variable",
  "propertyName",
  "attributeName",
  "tagName",
  "operator",
  "punctuation",
  "constant",
  "heading",
  "link",
  "invalid",
] as const satisfies readonly (keyof SyntaxTokens)[];
