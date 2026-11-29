import {
  RELEASE_MANIFEST,
  type ReleaseManifest,
} from "../release/manifest";

export type ActionId =
  | "toggle-sidebar"
  | "toggle-files"
  | "new-session"
  | "save-file"
  | "next-session"
  | "prev-session"
  | "next-project"
  | "prev-project"
  | "close-tab"
  | "next-tab"
  | "prev-tab"
  | "push-to-talk"
  | "push-to-talk-command";

export type ShortcutActions = {
  toggleSidebar(): void;
  toggleFiles(): void;
  newSession(): void;
  saveFile(): void;
  nextSession(): void;
  prevSession(): void;
  nextProject(): void;
  prevProject(): void;
  closeTab(): void;
  nextTab(): void;
  prevTab(): void;
  startVoice(): void;
  startVoiceCommand(): void;
  stopVoice(): void;
};

export const PUSH_TO_TALK_IDS: ActionId[] = [
  "push-to-talk",
  "push-to-talk-command",
];

export type Binding = {
  id: ActionId;
  combo: string;
  description: string;
  run(actions: ShortcutActions): void;
};

const ALL_BINDINGS: Binding[] = [
  {
    id: "toggle-sidebar",
    combo: "Mod-b",
    description: "Toggle projects sidebar",
    run: (a) => a.toggleSidebar(),
  },
  {
    id: "toggle-files",
    combo: "Mod-Shift-b",
    description: "Toggle files sidebar",
    run: (a) => a.toggleFiles(),
  },
  {
    id: "new-session",
    combo: "Mod-t",
    description: "New terminal session",
    run: (a) => a.newSession(),
  },
  {
    id: "save-file",
    combo: "Mod-s",
    description: "Save file",
    run: (a) => a.saveFile(),
  },
  {
    id: "next-session",
    combo: "Mod-Shift-]",
    description: "Next session",
    run: (a) => a.nextSession(),
  },
  {
    id: "prev-session",
    combo: "Mod-Shift-[",
    description: "Previous session",
    run: (a) => a.prevSession(),
  },
  {
    id: "next-project",
    combo: "Mod-Alt-ArrowDown",
    description: "Next project",
    run: (a) => a.nextProject(),
  },
  {
    id: "prev-project",
    combo: "Mod-Alt-ArrowUp",
    description: "Previous project",
    run: (a) => a.prevProject(),
  },
  {
    id: "close-tab",
    combo: "Mod-w",
    description: "Close tab",
    run: (a) => a.closeTab(),
  },
  {
    id: "next-tab",
    combo: "Ctrl-Tab",
    description: "Next tab",
    run: (a) => a.nextTab(),
  },
  {
    id: "prev-tab",
    combo: "Ctrl-Shift-Tab",
    description: "Previous tab",
    run: (a) => a.prevTab(),
  },
  {
    id: "push-to-talk",
    combo: "Mod-Shift-m",
    description: "Hold to talk",
    run: (a) => a.startVoice(),
  },
  {
    id: "push-to-talk-command",
    combo: "Mod-Shift-k",
    description: "Hold to talk — command mode (Pro)",
    run: (a) => a.startVoiceCommand(),
  },
];

export function bindingsFor(
  manifest: ReleaseManifest = RELEASE_MANIFEST,
): Binding[] {
  return manifest.features.voice
    ? ALL_BINDINGS
    : ALL_BINDINGS.filter((binding) => !PUSH_TO_TALK_IDS.includes(binding.id));
}

export const BINDINGS = bindingsFor();

let comboOverrides: Partial<Record<ActionId, string>> = {};

let shortcutCaptureActive = false;

export function setComboOverrides(overrides: Partial<Record<ActionId, string>>): void {
  comboOverrides = { ...overrides };
}

export function setShortcutCaptureActive(active: boolean): void {
  shortcutCaptureActive = active;
}

export function isShortcutCaptureActive(): boolean {
  return shortcutCaptureActive;
}

export function comboFor(id: ActionId): string {
  const binding = BINDINGS.find((item) => item.id === id);
  return comboOverrides[id] ?? binding?.combo ?? "";
}

export function detectMacPlatform(): boolean {
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  return (
    /Mac|iPhone|iPad|iPod/.test(nav?.platform ?? "") ||
    /Mac OS X/.test(nav?.userAgent ?? "")
  );
}

const MAC_KEYS: Record<string, string> = {
  Tab: "⇥",
  ArrowDown: "↓",
  ArrowUp: "↑",
};

const WINDOWS_KEYS: Record<string, string> = {
  Tab: "Tab",
  ArrowDown: "Down",
  ArrowUp: "Up",
};

export function labelForCombo(
  combo: string,
  isMac = detectMacPlatform(),
): string {
  const tokens = combo.split("-");
  const key = tokens.pop() ?? "";
  if (isMac) {
    const modifiers = tokens
      .map(
        (token) =>
          ({ Mod: "⌘", Ctrl: "⌃", Shift: "⇧", Alt: "⌥" })[token] ?? token,
      )
      .join("");
    return `${modifiers}${MAC_KEYS[key] ?? key.toUpperCase()}`;
  }
  const modifiers = tokens.map((token) => (token === "Mod" ? "Ctrl" : token));
  return [...modifiers, WINDOWS_KEYS[key] ?? key.toUpperCase()].join("+");
}

export function labelFor(id: ActionId, isMac = detectMacPlatform()): string {
  return labelForCombo(comboFor(id), isMac);
}
