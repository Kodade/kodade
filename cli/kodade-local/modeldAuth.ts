import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { join } from "node:path";
import { resolveAppDataDir } from "./license";

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const TOKEN_PATTERN = /^[a-f0-9]{64}$/;
const MAX_TOKEN_BYTES = 1024;

export function modeldTokenPath(dataDir: string, port: number): string {
  return join(dataDir, `kodade-modeld-${port}.token`);
}

function loopbackPort(baseUrl: string): number | null {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" || !LOOPBACK_HOSTS.has(url.hostname)) return null;
  return url.port ? Number(url.port) : 80;
}

export async function readModeldToken(
  baseUrl: string,
  options: { dataDir?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<string | undefined> {
  const explicit = (options.env ?? process.env).KODADE_MODELD_TOKEN?.trim();
  if (explicit) return explicit;
  const port = loopbackPort(baseUrl);
  if (port === null) return undefined;
  const path = modeldTokenPath(options.dataDir ?? resolveAppDataDir(), port);
  const before = await lstat(path).catch(() => null);
  if (!before?.isFile() || before.size > MAX_TOKEN_BYTES) return undefined;
  const noFollow = process.platform === "win32" ? 0 : constants.O_NOFOLLOW;
  const handle = await open(path, constants.O_RDONLY | noFollow).catch(() => null);
  if (!handle) return undefined;
  try {
    const token = (await handle.readFile("utf8")).trim();
    return TOKEN_PATTERN.test(token) ? token : undefined;
  } finally {
    await handle.close();
  }
}

export function modeldFetch(
  baseUrl: string,
  options: { dataDir?: string; env?: NodeJS.ProcessEnv; fetch?: FetchLike } = {},
): FetchLike {
  return async (input, init) => {
    const fetchImpl = options.fetch ?? globalThis.fetch;
    const token = await readModeldToken(baseUrl, options);
    if (!token) return fetchImpl(input, init);
    const headers = new Headers(init?.headers);
    headers.set("authorization", `Bearer ${token}`);
    return fetchImpl(input, { ...init, headers });
  };
}
