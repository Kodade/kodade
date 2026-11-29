import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";
import { createUpdateStore } from "./updateStore";

export const updateStore = createUpdateStore({ check, relaunch });

export function checkForUpdateOnLaunch(): void {
  void updateStore.getState().checkForUpdate({ silent: true });
}
