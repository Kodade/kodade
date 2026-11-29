/// <reference types="node" />

import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEV_PUBLIC_KEY } from "../src/license/__fixtures__/dev-keypair";
import { FEATURES } from "../src/license/features";
import { verifyLicense } from "../src/license/verify";

function mint(...args: string[]): string {
  const output = execFileSync(
    process.execPath,
    [join(process.cwd(), "scripts", "gen-dev-license.ts"), ...args],
    { encoding: "utf8" },
  );
  return output.trim().split("\n").at(-1) ?? "";
}

describe("scripts/gen-dev-license.ts", () => {
  it("mints a token the app verifier accepts with every catalog feature", () => {
    const result = verifyLicense(mint("--days", "1"), DEV_PUBLIC_KEY, Date.now());

    expect(result.status).toBe("valid");
    expect(result.token?.tier).toBe("pro");
    expect(result.token?.features).toEqual(Object.values(FEATURES));
  }, 30_000);

  it("mints a free token with no features", () => {
    const result = verifyLicense(mint("--tier", "free"), DEV_PUBLIC_KEY, Date.now());

    expect(result.status).toBe("valid");
    expect(result.token).toMatchObject({ tier: "free", features: [], expiry: null });
  }, 30_000);
});
