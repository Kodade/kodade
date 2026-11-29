export type Tier = "free" | "pro";

export type Feature = string;

export interface LicenseToken {
  id: string;
  tier: Tier;
  issuedAt: string;
  expiry: string | null;
  features: Feature[];
}

export type VerifyStatus =
  | "valid"
  | "expired"
  | "not-yet-valid"
  | "invalid-signature"
  | "malformed";

export interface VerifyResult {
  status: VerifyStatus;
  token: LicenseToken | null;
  message: string;
}

export interface Entitlements {
  tier: Tier;
  features: ReadonlySet<Feature>;
  hasFeature(feature: Feature): boolean;
}
