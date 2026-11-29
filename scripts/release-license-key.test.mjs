import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  devLicensePublicKey,
  verifyReleaseFrontend,
  verifyReleaseLicenseKey,
} from "./verify-public-release.mjs";

const devKey = devLicensePublicKey();
const productionKey = "a".repeat(64);

function frontendWith(contents) {
  const directory = mkdtempSync(join(tmpdir(), "kodade-frontend-"));
  mkdirSync(join(directory, "assets"));
  writeFileSync(join(directory, "assets", "index.js"), contents);
  return directory;
}

test("the dev key is read from the app's public-key source", () => {
  assert.match(devKey, /^[0-9a-f]{64}$/);
  assert.equal(
    devLicensePublicKey(`export const DEV_LICENSE_PUBLIC_KEY =\n  "${"b".repeat(64)}";`),
    "b".repeat(64),
  );
  assert.throws(() => devLicensePublicKey("export const KEY = 1;"), /DEV_LICENSE_PUBLIC_KEY/);
});

test("a public release refuses a missing, malformed, or development license key", () => {
  assert.throws(() => verifyReleaseLicenseKey({}), /set KODADE_LICENSE_PUBLIC_KEY/);
  assert.throws(
    () => verifyReleaseLicenseKey({ KODADE_LICENSE_PUBLIC_KEY: "not-hex" }),
    /64-character hex/,
  );
  assert.throws(
    () => verifyReleaseLicenseKey({ KODADE_LICENSE_PUBLIC_KEY: devKey.toUpperCase() }),
    /development key/,
  );
  assert.equal(
    verifyReleaseLicenseKey({ KODADE_LICENSE_PUBLIC_KEY: ` ${productionKey.toUpperCase()} ` }),
    productionKey,
  );
});

test("the built frontend must embed the production key and not the dev key", () => {
  const env = { KODADE_LICENSE_PUBLIC_KEY: productionKey };
  const good = frontendWith(`const k="${productionKey}";`);
  const dev = frontendWith(`const k="${productionKey}",d="${devKey}";`);
  const missing = frontendWith("const k='';");
  try {
    verifyReleaseFrontend(good, env);
    assert.throws(() => verifyReleaseFrontend(dev, env), /development license public key/);
    assert.throws(() => verifyReleaseFrontend(missing, env), /does not embed/);
    assert.throws(() => verifyReleaseFrontend(good, {}), /set KODADE_LICENSE_PUBLIC_KEY/);
  } finally {
    for (const directory of [good, dev, missing]) rmSync(directory, { recursive: true, force: true });
  }
});

test("the Windows installer built without the license-key guard is labelled QA-only", () => {
  const workflow = readFileSync(".github/workflows/windows.yml", "utf8");
  const releasing = readFileSync("docs/RELEASING.md", "utf8");
  const devBuild = /run: pnpm tauri build --bundles nsis/.test(workflow);
  const guarded = /verify-public-release\.mjs --license-key/.test(workflow);

  if (devBuild && !guarded) {
    assert.match(workflow, /^name: Windows QA verification$/m);
    const artifacts = [...workflow.matchAll(/^\s+name: (kodade-windows-[^\s$]+)/gm)].map(
      (match) => match[1],
    );
    assert.ok(artifacts.length > 0);
    for (const artifact of artifacts) assert.match(artifact, /^kodade-windows-qa-/);
    assert.match(releasing, /Windows x64: NSIS `setup\.exe` QA package only/);
  }
});
