import type { RemoteTarget, SshHost } from "./model";

const HOST_ALLOWLIST = /^[A-Za-z0-9][A-Za-z0-9._@:-]*$/;

const AD_HOC_SHAPE = /^(?:([A-Za-z0-9._-]+)@)?([A-Za-z0-9.-]+)(?::(\d+))?$/;

export type ParsedAdHocHost = {
  user?: string;
  host: string;
  port?: number;
};

function validateAlias(alias: string): string {
  if (!HOST_ALLOWLIST.test(alias)) {
    throw new Error(`invalid host: ${alias || "(empty)"}`);
  }
  return alias;
}

export function assertHost(host: string): string {
  return validateAlias(host);
}

export function parseAdHocHost(raw: string): ParsedAdHocHost | null {
  if (!HOST_ALLOWLIST.test(raw)) return null;
  const match = raw.match(AD_HOC_SHAPE);
  if (!match) return null;
  const [, user, host, portStr] = match;
  if (!host) return null;
  if (!portStr) return { user: user || undefined, host };
  const port = Number.parseInt(portStr, 10);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
  return { user: user || undefined, host, port };
}

export function buildSshLaunch(host: string | SshHost): string {
  if (typeof host !== "string") {
    return `ssh -t ${validateAlias(host.alias)}`;
  }
  const parsed = parseAdHocHost(host);
  if (!parsed) throw new Error(`invalid host: ${host || "(empty)"}`);
  const userHost = parsed.user ? `${parsed.user}@${parsed.host}` : parsed.host;
  return parsed.port
    ? `ssh -t ${userHost} -p ${parsed.port}`
    : `ssh -t ${userHost}`;
}

export function quotePosix(s: string): string {
  return `'${s.replace(/'/g, `'"'"'`)}'`;
}

function quoteRemotePath(path: string): string {
  if (path === "~") return `"$HOME"`;
  if (path.startsWith("~/")) {
    return `"$HOME"/${quotePosix(path.slice(2))}`;
  }
  return quotePosix(path);
}

export function quoteRemoteArgv(argv: string[]): string[] {
  return argv.map(quotePosix);
}

export function buildRemoteProgramLaunch(
  program: string,
  args: string[] = [],
): string {
  if (!/^[A-Za-z0-9._-]+$/.test(program)) {
    throw new Error(`invalid remote program: ${program || "(empty)"}`);
  }
  return `exec ${[program, ...args].map(quotePosix).join(" ")}`;
}

export function buildRemoteAgentSpawn(
  target: RemoteTarget,
  program: string,
  args: string[],
): { bin: "ssh"; args: string[] } {
  const host = validateAlias(target.host);
  const remote = `cd ${quoteRemotePath(target.path)} && ${buildRemoteProgramLaunch(program, args)}`;
  return {
    bin: "ssh",
    args: ["-o", "BatchMode=yes", "-T", host, "--", remote],
  };
}

export function buildRemoteListArgv(
  path: string,
  maxDepth: number,
  entryCap: number,
): string[] {
  const probe =
    `for tool in find tr head; do command -v "$tool" >/dev/null 2>&1 || exit 127; done; ` +
    `cd ${quoteRemotePath(path)} && ` +
    `find . -maxdepth ${maxDepth} ` +
    `\\( -name .git -o -name node_modules \\) -prune ` +
    `-o -type d -exec printf 'D:%s\\000' {} \\; ` +
    `-o -type f -exec printf 'F:%s\\000' {} \\; ` +
    `-o -type l -exec printf 'L:%s\\000' {} \\; ` +
    `| tr '\\000\\n' '\\n\\000' ` +
    `| head -n ${entryCap + 1}`;
  return quoteRemoteArgv(["sh", "-c", probe]);
}

export function buildRemotePreviewArgv(
  path: string,
  byteCap: number,
): string[] {
  return [
    ...quoteRemoteArgv(["head", "-c", String(byteCap + 1)]),
    quoteRemotePath(path),
  ];
}

export function quoteWindowsArg(s: string): string {
  let out = "";
  let backslashes = 0;
  for (const c of s) {
    if (c === "\\") {
      backslashes++;
      continue;
    }
    out += c === '"' ? "\\".repeat(backslashes * 2 + 1) : "\\".repeat(backslashes);
    out += c;
    backslashes = 0;
  }
  return `"${out}${"\\".repeat(backslashes * 2)}"`;
}

const POWERSHELL_ENV_REFERENCE = /%[^%]+%/;

function powerShellVerbatim(s: string): string {
  if (POWERSHELL_ENV_REFERENCE.test(s)) {
    throw new Error("a remote command containing %NAME% cannot be typed into PowerShell safely");
  }
  return `--% ${quoteWindowsArg(s)}`;
}

export type LocalShellKind = "posix" | "powershell";

function defaultLocalShell(): LocalShellKind {
  return /Win/i.test(navigator.platform) ? "powershell" : "posix";
}

export function buildSshProjectLaunch(
  target: RemoteTarget,
  remoteCommand: string = `exec "$SHELL" -l`,
  localShell: LocalShellKind = defaultLocalShell(),
): string {
  const host = validateAlias(target.host);
  const remote = `cd ${quoteRemotePath(target.path)} && ${remoteCommand}`;
  const quoteOuter = localShell === "posix" ? quotePosix : powerShellVerbatim;
  return `ssh -t ${host} ${quoteOuter(remote)}`;
}
