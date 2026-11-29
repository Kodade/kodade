import { createStore } from "zustand/vanilla";
import {
  THEMES,
  THEMES_BY_ID,
  SYSTEM_DARK_THEME,
  SYSTEM_LIGHT_THEME,
  type Theme,
} from "../themes";

export type ThemeSelection = "system" | string;

export type ThemeDeps = {
  prefersDark: () => boolean;
  save: (selection: ThemeSelection) => void;
  apply: (theme: Theme) => void;
};

export type ThemeState = {
  selection: ThemeSelection;
  resolved: Theme;
  themes: Theme[];

  setSelection(selection: ThemeSelection): void;
  systemAppearanceChanged(): void;
  reapply(): void;
};

export function resolveTheme(selection: ThemeSelection, prefersDark: boolean): Theme {
  if (selection && selection !== "system") {
    const picked = THEMES_BY_ID[selection];
    if (picked) return picked;
  }
  return prefersDark ? SYSTEM_DARK_THEME : SYSTEM_LIGHT_THEME;
}

function coerceSelection(selection: ThemeSelection): ThemeSelection {
  return selection === "system" || THEMES_BY_ID[selection] ? selection : "system";
}

export function createThemeStore(deps: ThemeDeps, initialSelection: ThemeSelection = "system") {
  const initialEffective = coerceSelection(initialSelection);
  const initial = resolveTheme(initialEffective, deps.prefersDark());

  return createStore<ThemeState>((set, get) => {
    const applySelection = (selection: ThemeSelection, persist: boolean) => {
      const effective = coerceSelection(selection);
      const resolved = resolveTheme(effective, deps.prefersDark());
      const themeChanged = resolved.id !== get().resolved.id;
      set({ selection: effective, resolved });
      if (themeChanged) deps.apply(resolved);
      if (persist) deps.save(effective);
    };

    return {
      selection: initialEffective,
      resolved: initial,
      themes: THEMES,

      setSelection(selection: ThemeSelection) {
        applySelection(selection, true);
      },

      systemAppearanceChanged() {
        if (get().selection !== "system") return;
        applySelection("system", false);
      },

      reapply() {
        deps.apply(get().resolved);
      },
    };
  });
}
