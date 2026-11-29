import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { modeldFetch, modeldTokenPath, readModeldToken } from "./modeldAuth";

const TOKEN = "a".repeat(64);

describe("modeld launch token", () => {
  let dataDir: string;

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "kodade-modeld-token-"));
  });

  afterEach(async () => {
    await rm(dataDir, { recursive: true, force: true });
  });

  it("reads the token the daemon published for the base URL's port", async () => {
    await writeFile(modeldTokenPath(dataDir, 4470), `${TOKEN}\n`);
    await expect(
      readModeldToken("http://127.0.0.1:4470", { dataDir, env: {} }),
    ).resolves.toBe(TOKEN);
    await expect(
      readModeldToken("http://localhost:4471", { dataDir, env: {} }),
    ).resolves.toBeUndefined();
  });

  it("never sends a local token to a remote endpoint", async () => {
    await writeFile(modeldTokenPath(dataDir, 4470), TOKEN);
    await expect(
      readModeldToken("http://studio.lan:4470", { dataDir, env: {} }),
    ).resolves.toBeUndefined();
  });

  it("prefers KODADE_MODELD_TOKEN over the token file", async () => {
    await expect(
      readModeldToken("http://studio.lan:4470", {
        dataDir,
        env: { KODADE_MODELD_TOKEN: "explicit" },
      }),
    ).resolves.toBe("explicit");
  });

  it("ignores malformed and symlinked token files", async () => {
    await writeFile(modeldTokenPath(dataDir, 4470), "short");
    await expect(
      readModeldToken("http://127.0.0.1:4470", { dataDir, env: {} }),
    ).resolves.toBeUndefined();
    const target = join(dataDir, "elsewhere");
    await writeFile(target, TOKEN);
    await symlink(target, modeldTokenPath(dataDir, 4471));
    await expect(
      readModeldToken("http://127.0.0.1:4471", { dataDir, env: {} }),
    ).resolves.toBeUndefined();
  });

  it("adds the current launch token to every request", async () => {
    const fetch = vi.fn(async () => new Response("{}"));
    const authed = modeldFetch("http://127.0.0.1:4470", { dataDir, env: {}, fetch });
    await writeFile(modeldTokenPath(dataDir, 4470), TOKEN);
    await authed("http://127.0.0.1:4470/v1/models", {
      headers: { "content-type": "application/json" },
    });
    const relaunched = "b".repeat(64);
    await writeFile(modeldTokenPath(dataDir, 4470), relaunched);
    await authed("http://127.0.0.1:4470/v1/models");

    const headers = fetch.mock.calls.map(
      (call) => new Headers((call as unknown as [string, RequestInit])[1].headers),
    );
    expect(headers[0].get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(headers[0].get("content-type")).toBe("application/json");
    expect(headers[1].get("authorization")).toBe(`Bearer ${relaunched}`);
  });
});
