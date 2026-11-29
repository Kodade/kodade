import { describe, expect, it } from "vitest";
import { DEV_PUBLIC_KEY_HEX } from "./__fixtures__/dev-keypair";
import { DEV_LICENSE_PUBLIC_KEY, LICENSE_PUBLIC_KEY } from "./public-key";

describe("license public key", () => {
  it("keeps the development key equal to the dev fixture keypair", () => {
    expect(DEV_LICENSE_PUBLIC_KEY).toBe(DEV_PUBLIC_KEY_HEX);
  });

  it("falls back to the development key when no release key is configured", () => {
    expect(LICENSE_PUBLIC_KEY).toBe(DEV_LICENSE_PUBLIC_KEY);
  });
});
