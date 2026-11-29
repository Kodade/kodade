import { getVersion } from "@tauri-apps/api/app";

export const FALLBACK_APP_VERSION = __APP_VERSION__;

export async function loadAppVersion(): Promise<string> {
  try {
    return await getVersion();
  } catch {
    return FALLBACK_APP_VERSION;
  }
}
