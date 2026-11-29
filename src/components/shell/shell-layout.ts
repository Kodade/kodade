import { DEFAULT_SIZES } from "../layout";

export type ShellTabId = "agents" | "code" | "editor" | "task";
export type CodePaneMode = "both" | "chat" | "terminal";
export type CodeExpandTarget = "chat" | "terminal" | null;

export interface ShellLayout {
  version: 2;
  activeTab: ShellTabId;
  sidebarPct: number;
  code: { mode: CodePaneMode; chatPct: number; expanded: CodeExpandTarget };
  editor: { filesPct: number; panels: { github: boolean; review: boolean } };
}

const SHELL_TAB_IDS: readonly ShellTabId[] = ["agents", "code", "editor", "task"];
const CODE_PANE_MODES: readonly CodePaneMode[] = ["both", "chat", "terminal"];
const CODE_EXPAND_TARGETS: readonly CodeExpandTarget[] = [
  "chat",
  "terminal",
  null,
];

export const SPLIT_MIN = 10;
export const SPLIT_MAX = 90;
export const SIDEBAR_MIN = 8;
export const SIDEBAR_MAX = 40;

const V1_SIDEBAR = 0;
const V1_FILES = 2;
const V1_EDITOR = 3;

const DEFAULT_SIDEBAR_PCT = DEFAULT_SIZES[V1_SIDEBAR];
const DEFAULT_FILES_PCT = round2(
  (DEFAULT_SIZES[V1_FILES] / (DEFAULT_SIZES[V1_FILES] + DEFAULT_SIZES[V1_EDITOR])) *
    100,
);
const DEFAULT_CHAT_PCT = 50;

export function defaultShellLayout(): ShellLayout {
  return {
    version: 2,
    activeTab: "code",
    sidebarPct: clampOr(DEFAULT_SIDEBAR_PCT, SIDEBAR_MIN, SIDEBAR_MAX, 14),
    code: { mode: "both", chatPct: DEFAULT_CHAT_PCT, expanded: null },
    editor: {
      filesPct: DEFAULT_FILES_PCT,
      panels: { github: false, review: false },
    },
  };
}

export function isShellLayout(value: unknown): value is ShellLayout {
  if (!isRecord(value)) return false;
  if (value.version !== 2) return false;
  if (!isTab(value.activeTab)) return false;
  if (!inRange(value.sidebarPct, SIDEBAR_MIN, SIDEBAR_MAX)) return false;

  const code = value.code;
  if (!isRecord(code)) return false;
  if (!CODE_PANE_MODES.includes(code.mode as CodePaneMode)) return false;
  if (!inRange(code.chatPct, SPLIT_MIN, SPLIT_MAX)) return false;
  if (!CODE_EXPAND_TARGETS.includes(code.expanded as CodeExpandTarget))
    return false;

  const editor = value.editor;
  if (!isRecord(editor)) return false;
  if (!inRange(editor.filesPct, SPLIT_MIN, SPLIT_MAX)) return false;
  const panels = editor.panels;
  if (!isRecord(panels)) return false;
  if (typeof panels.github !== "boolean") return false;
  if (typeof panels.review !== "boolean") return false;

  return true;
}

export function migrateShellLayout(persisted: unknown): ShellLayout {
  const defaults = defaultShellLayout();

  if (isShellLayout(persisted)) {
    return {
      version: 2,
      activeTab: persisted.activeTab,
      sidebarPct: persisted.sidebarPct,
      code: {
        mode: persisted.code.mode,
        chatPct: persisted.code.chatPct,
        expanded: null,
      },
      editor: {
        filesPct: persisted.editor.filesPct,
        panels: {
          github: persisted.editor.panels.github,
          review: persisted.editor.panels.review,
        },
      },
    };
  }

  if (!isRecord(persisted) && !Array.isArray(persisted)) return defaults;

  const v1 = readV1Geometry(persisted);
  if (v1) {
    return {
      ...defaults,
      sidebarPct: v1.sidebarPct,
      editor: { ...defaults.editor, filesPct: v1.filesPct },
    };
  }

  const source = isRecord(persisted) ? persisted : {};
  const code = isRecord(source.code) ? source.code : {};
  const editor = isRecord(source.editor) ? source.editor : {};
  const panels = isRecord(editor.panels) ? editor.panels : {};

  return {
    version: 2,
    activeTab: isTab(source.activeTab) ? source.activeTab : defaults.activeTab,
    sidebarPct: clampOr(
      source.sidebarPct,
      SIDEBAR_MIN,
      SIDEBAR_MAX,
      defaults.sidebarPct,
    ),
    code: {
      mode: CODE_PANE_MODES.includes(code.mode as CodePaneMode)
        ? (code.mode as CodePaneMode)
        : defaults.code.mode,
      chatPct: clampOr(
        code.chatPct,
        SPLIT_MIN,
        SPLIT_MAX,
        defaults.code.chatPct,
      ),
      expanded: null,
    },
    editor: {
      filesPct: clampOr(
        editor.filesPct,
        SPLIT_MIN,
        SPLIT_MAX,
        defaults.editor.filesPct,
      ),
      panels: {
        github:
          typeof panels.github === "boolean"
            ? panels.github
            : defaults.editor.panels.github,
        review:
          typeof panels.review === "boolean"
            ? panels.review
            : defaults.editor.panels.review,
      },
    },
  };
}

function readV1Geometry(
  persisted: object,
): { sidebarPct: number; filesPct: number } | null {
  const sizes = readV1Sizes(persisted);
  if (!sizes) return null;

  const files = sizes[V1_FILES];
  const editorArea = files + sizes[V1_EDITOR];
  const ratio = editorArea > 0 ? (files / editorArea) * 100 : Number.NaN;

  return {
    sidebarPct: v1Pct(sizes[V1_SIDEBAR], SIDEBAR_MIN, SIDEBAR_MAX, DEFAULT_SIDEBAR_PCT),
    filesPct: v1Pct(ratio, SPLIT_MIN, SPLIT_MAX, DEFAULT_FILES_PCT),
  };
}

function v1Pct(raw: number, min: number, max: number, fallback: number): number {
  if (!isFiniteNumber(raw) || raw < min) return fallback;
  return round2(Math.min(raw, max));
}

function readV1Sizes(persisted: object): number[] | null {
  const sizes = Array.isArray(persisted)
    ? persisted
    : v1MapToSizes(persisted as Record<string, unknown>);
  if (!sizes || sizes.length !== 4) return null;
  if (!sizes.every((n) => isFiniteNumber(n) && n >= 0)) return null;
  const sum = sizes.reduce((total, n) => total + n, 0);
  if (sum < 90 || sum > 110) return null;
  return sizes;
}

function v1MapToSizes(map: Record<string, unknown>): number[] | null {
  if ("version" in map) return null;
  const sizes = ["sidebar", "terminal", "files", "editor"].map((id) => map[id]);
  if (!sizes.every(isFiniteNumber)) return null;
  return sizes as number[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTab(value: unknown): value is ShellTabId {
  return SHELL_TAB_IDS.includes(value as ShellTabId);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function inRange(value: unknown, min: number, max: number): boolean {
  return isFiniteNumber(value) && value >= min && value <= max;
}

function clampOr(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  if (!isFiniteNumber(value)) return fallback;
  return round2(Math.min(Math.max(value, min), max));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
