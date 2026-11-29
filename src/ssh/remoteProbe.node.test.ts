import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildRemoteListArgv } from "./command";
import { parseRemoteFind } from "./remoteTree";

const posix = process.platform !== "win32";
const scratch: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kodade-probe-"));
  scratch.push(dir);
  return dir;
}

function which(tool: string): string {
  const dirs = (process.env.PATH ?? "").split(delimiter);
  const found = dirs.map((dir) => join(dir, tool)).find((candidate) => existsSync(candidate));
  if (!found) throw new Error(`${tool} is not on PATH`);
  return found;
}

function pathWith(tools: string[]): string {
  const bin = tempDir();
  for (const tool of tools) symlinkSync(which(tool), join(bin, tool));
  return bin;
}

function runAsRemoteLoginShell(argv: string[], path: string, home = tmpdir()) {
  return spawnSync("/bin/sh", ["-c", argv.join(" ")], {
    encoding: "utf8",
    env: { PATH: path, HOME: home },
  });
}

afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe.runIf(posix)("the remote listing probe on a real sh", () => {
  const tools = ["sh", "find", "tr", "head", "printf"];

  it("lists a file whose name contains a newline under its real name", () => {
    const root = tempDir();
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "two\nlines.txt"), "");
    writeFileSync(join(root, "plain.txt"), "");

    const res = runAsRemoteLoginShell(buildRemoteListArgv(root, 4, 2000), pathWith(tools));
    expect(res.status).toBe(0);

    const listing = parseRemoteFind(root, res.stdout, 2000);
    const src = listing.nodes.find((node) => node.name === "src");
    expect(src?.children?.map((node) => node.name)).toEqual(["two\nlines.txt"]);
    expect(src?.children?.[0].path).toBe(`${root}/src/two\nlines.txt`);
    expect(listing.nodes.map((node) => node.name)).toEqual(["src", "plain.txt"]);
  });

  it("still caps the listing by entries, not by lines inside names", () => {
    const root = tempDir();
    for (const name of ["a\nb", "c", "d", "e"]) writeFileSync(join(root, name), "");

    const exactCap = 5;
    const res = runAsRemoteLoginShell(buildRemoteListArgv(root, 4, exactCap), pathWith(tools));
    const listing = parseRemoteFind(root, res.stdout, exactCap);
    expect(listing.truncated).toBe(false);
    expect(listing.nodes.map((node) => node.name)).toEqual(["a\nb", "c", "d", "e"]);
  });

  it("expands a home-relative root with spaces on the remote", () => {
    const home = tempDir();
    mkdirSync(join(home, "my code"));
    writeFileSync(join(home, "my code", "a.txt"), "");

    const res = runAsRemoteLoginShell(buildRemoteListArgv("~/my code", 4, 2000), pathWith(tools), home);
    expect(res.status).toBe(0);
    expect(parseRemoteFind("~/my code", res.stdout, 2000).nodes.map((node) => node.path)).toEqual([
      "~/my code/a.txt",
    ]);
  });

  it("exits 127 when the host has sh but no find", () => {
    const root = tempDir();
    writeFileSync(join(root, "a.txt"), "");

    const res = runAsRemoteLoginShell(
      buildRemoteListArgv(root, 4, 2000),
      pathWith(tools.filter((tool) => tool !== "find")),
    );
    expect(res.status).toBe(127);
  });

  it("exits 127 when find rejects -maxdepth", () => {
    const root = tempDir();
    writeFileSync(join(root, "a.txt"), "");
    const bin = pathWith(tools.filter((tool) => tool !== "find"));
    writeFileSync(
      join(bin, "find"),
      `#!/bin/sh\nfor arg; do [ "$arg" = -maxdepth ] && { echo "find: bad option -maxdepth" >&2; exit 1; }; done\nexec ${which("find")} "$@"\n`,
    );
    chmodSync(join(bin, "find"), 0o755);

    const res = runAsRemoteLoginShell(buildRemoteListArgv(root, 4, 2000), bin);
    expect(res.status).toBe(127);
  });

  it("exits 127 when the host has no external printf for find -exec", () => {
    const root = tempDir();
    writeFileSync(join(root, "a.txt"), "");

    const res = runAsRemoteLoginShell(
      buildRemoteListArgv(root, 4, 2000),
      pathWith(tools.filter((tool) => tool !== "printf")),
    );
    expect(res.status).toBe(127);
  });
});
