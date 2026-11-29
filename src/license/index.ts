import { invoke } from "@tauri-apps/api/core";
import { createLicenseStore } from "./licenseStore";
import { LICENSE_PUBLIC_KEY } from "./public-key";
import { verifyLicense } from "./verify";
import type { Feature } from "./types";

const STORAGE_KEY = "kodade.license.token";
let mirrorQueue: Promise<void> = Promise.resolve();

function mirrorSharedToken(token: string | null): void {
  mirrorQueue = mirrorQueue
    .then(() => invoke<void>("license_token_write", { token }))
    .catch(() => undefined);
}

function loadToken(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function saveToken(token: string | null): void {
  try {
    if (token === null) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, token);
  } catch {
  }
}

export const licenseStore = createLicenseStore({
  publicKey: LICENSE_PUBLIC_KEY,
  verify: verifyLicense,
  now: () => Date.now(),
  load: loadToken,
  save: saveToken,
  mirror: mirrorSharedToken,
});

export function hasFeature(feature: Feature): boolean {
  return licenseStore.getState().hasFeature(feature);
}

export { FEATURES } from "./features";
export type { KnownFeature } from "./features";
export { freeEntitlements } from "./entitlements";
export type {
  Entitlements,
  Feature,
  LicenseToken,
  Tier,
  VerifyResult,
  VerifyStatus,
} from "./types";
export type { LicenseState, LicenseStatus } from "./licenseStore";
