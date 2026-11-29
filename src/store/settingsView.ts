import { createStore } from "zustand/vanilla";
import type { SettingsSectionId } from "../components/settings/registry";

export type SettingsViewState = {
  section: SettingsSectionId | null;
  open(section?: SettingsSectionId): void;
  close(): void;
};

export const settingsViewStore = createStore<SettingsViewState>((set) => ({
  section: null,
  open: (section = "general") => set({ section }),
  close: () => set({ section: null }),
}));
