import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildSshProjectLaunch, quotePosix } from "./command";

const onWindows = process.platform === "win32";

function psLiteral(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

function available(shell: string): boolean {
  return onWindows && spawnSync(shell, ["-NoProfile", "-Command", "exit 0"]).status === 0;
}

const shells = [
  ["Windows PowerShell 5.1", "powershell.exe"],
  ["PowerShell 7", "pwsh"],
] as const;

const paths = [
  "/home/keith/my app",
  "/home/it's here",
  "/srv/it's 'quoted' twice",
  "/tmp/back\\slash dir\\",
  "/srv/$HOME (copy)",
];

describe.runIf(onWindows)("buildSshProjectLaunch through a real PowerShell", () => {
  const dir = onWindows ? mkdtempSync(join(tmpdir(), "kodade-ps-")) : "";
  const echo = join(dir, "argv.js");
  if (onWindows) {
    writeFileSync(echo, "process.stdout.write(JSON.stringify(process.argv.slice(2)))");
  }

  afterAll(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  for (const [label, shell] of shells) {
    it.runIf(available(shell)).each(paths)(`${label} passes %s to the native ssh argv intact`, (path) => {
      const launch = buildSshProjectLaunch({ host: "box", path }, undefined, "powershell");
      const script = join(dir, `launch-${shell}.ps1`);
      const line = launch.replace(/^ssh /, `& ${psLiteral(process.execPath)} ${psLiteral(echo)} `);
      writeFileSync(script, `\uFEFF${line}\r\n`, "utf8");
      const stdout = execFileSync(shell, ["-NoProfile", "-NonInteractive", "-File", script], {
        encoding: "utf8",
      });
      expect(JSON.parse(stdout)).toEqual([
        "-t",
        "box",
        `cd ${quotePosix(path)} && exec $SHELL -l`,
      ]);
    });
  }
});
