import type { Entitlements, Feature, Tier, VerifyResult } from "./types";

function makeEntitlements(tier: Tier, features: readonly Feature[]): Entitlements {
  const set = new Set(features);
  return {
    tier,
    features: set,
    hasFeature: (feature: Feature) => set.has(feature),
  };
}

export function freeEntitlements(): Entitlements {
  return makeEntitlements("free", []);
}

export function entitlementsFor(result: VerifyResult): Entitlements {
  if (result.status === "valid" && result.token) {
    return makeEntitlements(result.token.tier, result.token.features);
  }
  return freeEntitlements();
}
