import { createStore } from "zustand/vanilla";
import { entitlementsFor, freeEntitlements } from "./entitlements";
import type {
  Entitlements,
  Feature,
  LicenseToken,
  VerifyResult,
  VerifyStatus,
} from "./types";

export type LicenseDeps = {
  publicKey: Uint8Array | string;
  verify: (token: string, publicKey: Uint8Array | string, now: number) => VerifyResult;
  now: () => number;
  load: () => string | null;
  save: (token: string | null) => void;
  mirror: (validToken: string | null) => void;
};

export type LicenseStatus = VerifyStatus | "none";

export type LicenseState = {
  entitlements: Entitlements;
  status: LicenseStatus;
  message: string | null;
  token: LicenseToken | null;

  activate(tokenString: string): VerifyResult;

  deactivate(): void;

  refresh(): void;

  hasFeature(feature: Feature): boolean;
};

export function createLicenseStore(deps: LicenseDeps) {
  let current: string | null = null;

  return createStore<LicenseState>((set, get) => {
    const apply = (result: VerifyResult) =>
      set({
        entitlements: entitlementsFor(result),
        status: result.status,
        message: result.message,
        token: result.token,
      });

    const stored = deps.load();
    let initialState: Pick<LicenseState, "entitlements" | "status" | "message" | "token">;
    if (stored) {
      current = stored;
      const result = deps.verify(stored, deps.publicKey, deps.now());
      deps.mirror(result.status === "valid" ? stored : null);
      initialState = {
        entitlements: entitlementsFor(result),
        status: result.status,
        message: result.message,
        token: result.token,
      };
    } else {
      deps.mirror(null);
      initialState = {
        entitlements: freeEntitlements(),
        status: "none",
        message: null,
        token: null,
      };
    }

    return {
      ...initialState,

      activate(tokenString: string) {
        const candidate = tokenString.trim();
        const result = deps.verify(candidate, deps.publicKey, deps.now());
        deps.mirror(result.status === "valid" ? candidate : null);
        if (result.status === "malformed" || result.status === "invalid-signature") {
          set({ status: result.status, message: result.message });
          return result;
        }
        current = candidate;
        deps.save(current);
        apply(result);
        return result;
      },

      deactivate() {
        current = null;
        deps.save(null);
        deps.mirror(null);
        set({
          entitlements: freeEntitlements(),
          status: "none",
          message: null,
          token: null,
        });
      },

      refresh() {
        if (!current) return;
        const result = deps.verify(current, deps.publicKey, deps.now());
        deps.mirror(result.status === "valid" ? current : null);
        apply(result);
      },

      hasFeature(feature: Feature) {
        return get().entitlements.hasFeature(feature);
      },
    };
  });
}
