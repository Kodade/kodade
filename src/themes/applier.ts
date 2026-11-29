import type { ITheme } from "@xterm/xterm";
import { EditorView } from "@codemirror/view";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";
import type { Extension } from "@codemirror/state";
import type { Theme } from "./schema";
import { CHROME_KEYS, UI_KEYS } from "./schema";
import { monoFontFamily } from "../platform/fonts";

export const CSS_VARS: Record<(typeof UI_KEYS)[number], string> = {
  bg: "--kd-bg",
  surface: "--kd-surface",
  surfaceHover: "--kd-surface-hover",
  border: "--kd-border",
  text: "--kd-text",
  textDim: "--kd-text-dim",
  accent: "--kd-accent",
  accentText: "--kd-accent-text",
};

export const CHROME_VARS: Record<(typeof CHROME_KEYS)[number], string> = {
  radiusSm: "--kd-radius-sm",
  radiusMd: "--kd-radius-md",
  radiusLg: "--kd-radius-lg",
  radiusXl: "--kd-radius-xl",
};

export function applyCssVars(theme: Theme, root?: HTMLElement): void {
  const el = root ?? document.documentElement;
  for (const key of UI_KEYS) {
    el.style.setProperty(CSS_VARS[key], theme.ui[key]);
  }
  for (const key of CHROME_KEYS) {
    el.style.setProperty(CHROME_VARS[key], theme.chrome[key]);
  }
  el.style.setProperty("color-scheme", theme.appearance);
  el.style.setProperty("--kd-success", theme.terminal.ansi.green);
  el.style.setProperty("--kd-warning", theme.terminal.ansi.yellow);
  el.style.setProperty("--kd-error", theme.terminal.ansi.red);
  const a = theme.terminal.ansi;
  el.style.setProperty("--kd-icon-folder", a.yellow);
  el.style.setProperty("--kd-icon-code", a.blue);
  el.style.setProperty("--kd-icon-markup", a.red);
  el.style.setProperty("--kd-icon-style", a.magenta);
  el.style.setProperty("--kd-icon-config", a.brightYellow);
  el.style.setProperty("--kd-icon-shell", a.green);
  el.style.setProperty("--kd-icon-image", a.cyan);
  el.style.setProperty("--kd-icon-pdf", a.red);
}

export function toXtermTheme(theme: Theme): ITheme {
  const a = theme.terminal.ansi;
  return {
    background: theme.terminal.background,
    foreground: theme.terminal.foreground,
    cursor: theme.terminal.cursor,
    cursorAccent: theme.terminal.background,
    selectionBackground: theme.terminal.selection,
    black: a.black,
    red: a.red,
    green: a.green,
    yellow: a.yellow,
    blue: a.blue,
    magenta: a.magenta,
    cyan: a.cyan,
    white: a.white,
    brightBlack: a.brightBlack,
    brightRed: a.brightRed,
    brightGreen: a.brightGreen,
    brightYellow: a.brightYellow,
    brightBlue: a.brightBlue,
    brightMagenta: a.brightMagenta,
    brightCyan: a.brightCyan,
    brightWhite: a.brightWhite,
  };
}

export function buildHighlightStyle(theme: Theme): HighlightStyle {
  const s = theme.syntax;
  return HighlightStyle.define([
    {
      tag: [t.comment, t.lineComment, t.blockComment, t.docComment],
      color: s.comment,
      ...(s.commentItalic ? { fontStyle: "italic" } : {}),
    },
    {
      tag: [
        t.keyword,
        t.modifier,
        t.controlKeyword,
        t.operatorKeyword,
        t.definitionKeyword,
        t.moduleKeyword,
      ],
      color: s.keyword,
    },
    { tag: [t.string, t.special(t.string), t.regexp], color: s.string },
    { tag: t.number, color: s.number },
    {
      tag: [
        t.function(t.variableName),
        t.function(t.propertyName),
        t.definition(t.function(t.variableName)),
      ],
      color: s.functionName,
    },
    { tag: [t.typeName, t.className, t.namespace], color: s.typeName },
    { tag: t.propertyName, color: s.propertyName },
    { tag: t.attributeName, color: s.attributeName },
    { tag: [t.tagName, t.angleBracket], color: s.tagName },
    {
      tag: [t.bool, t.null, t.atom, t.constant(t.variableName), t.self, t.meta],
      color: s.constant,
    },
    { tag: [t.variableName, t.definition(t.variableName)], color: s.variable },
    { tag: t.operator, color: s.operator },
    {
      tag: [
        t.punctuation,
        t.bracket,
        t.squareBracket,
        t.paren,
        t.brace,
        t.separator,
      ],
      color: s.punctuation,
    },
    { tag: t.heading, color: s.heading, fontWeight: "bold" },
    { tag: [t.link, t.url], color: s.link },
    { tag: t.invalid, color: s.invalid },
  ]);
}

export function toCodeMirrorTheme(theme: Theme): Extension {
  const ui = theme.ui;
  const dark = theme.appearance === "dark";

  const mono = monoFontFamily();

  const view = EditorView.theme(
    {
      "&": { color: ui.text, backgroundColor: ui.bg },
      ".cm-content": { caretColor: ui.text, fontFamily: mono, fontSize: "13px", lineHeight: "1.5" },
      ".cm-cursor, .cm-dropCursor": { borderLeftColor: ui.text },
      "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
        { backgroundColor: theme.terminal.selection },
      ".cm-gutters": {
        backgroundColor: ui.bg,
        color: ui.textDim,
        border: "none",
        fontFamily: mono,
        fontSize: "13px",
        lineHeight: "1.5",
      },
      ".cm-activeLine": { backgroundColor: ui.surfaceHover + "66" },
      ".cm-activeLineGutter": { backgroundColor: ui.surfaceHover + "66" },
      ".cm-lineNumbers .cm-gutterElement": { color: ui.textDim },
    },
    { dark },
  );

  return [view, syntaxHighlighting(buildHighlightStyle(theme))];
}
