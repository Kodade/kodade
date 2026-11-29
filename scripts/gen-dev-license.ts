import { DEV_PUBLIC_KEY_HEX, signLicense } from "../src/license/__fixtures__/dev-keypair.ts";
import { FEATURES } from "../src/license/features.ts";
import type { LicenseToken, Tier } from "../src/license/types.ts";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function tierArg(value: string | undefined): Tier {
  if (value === undefined || value === "pro") return "pro";
  if (value === "free") return "free";
  throw new Error(`--tier must be free or pro, not ${value}`);
}

const tier = tierArg(arg("tier"));
const featuresOverride = arg("features")
  ?.split(",")
  .map((f) => f.trim())
  .filter(Boolean);
const daysRaw = arg("days");
const days = daysRaw ? Number(daysRaw) : null;
const now = Date.now();

const payload: LicenseToken = {
  id: `dev-${now}`,
  tier,
  issuedAt: new Date(now).toISOString(),
  expiry:
    days === null ? null : new Date(now + days * 86_400_000).toISOString(),
  features: tier === "free" ? [] : (featuresOverride ?? Object.values(FEATURES)),
};

console.log("dev public key:", DEV_PUBLIC_KEY_HEX);
console.log("token payload: ", JSON.stringify(payload));
console.log("");
console.log(signLicense(payload));
