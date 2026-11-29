export type SshHost = {
  alias: string;
  hostName?: string;
  user?: string;
  port?: number;
};

export type RemoteTarget = {
  host: string;
  path: string;
};

export function remoteTargetKey(target: RemoteTarget): string {
  return `${target.host}\0${target.path}`;
}

export const REMOTE_PROJECT_PREFIX = "remote:";

export function remoteProjectId(target: RemoteTarget): string {
  return `${REMOTE_PROJECT_PREFIX}${encodeURIComponent(target.host)}:${encodeURIComponent(target.path)}`;
}

export function remoteTargetForProjectId(
  targets: readonly RemoteTarget[],
  projectId: string,
): RemoteTarget | null {
  return targets.find((target) => remoteProjectId(target) === projectId) ?? null;
}

export function parseRemoteTarget(value: unknown): RemoteTarget | null {
  if (typeof value !== "object" || value === null) return null;
  const c = value as Record<string, unknown>;
  if (typeof c.host !== "string" || typeof c.path !== "string") return null;
  if (c.host === "" || c.path === "") return null;
  if (/\p{Cc}/u.test(c.host) || /\p{Cc}/u.test(c.path)) return null;
  return { host: c.host, path: c.path };
}

export const REMOTE_SESSION_PREFIX = "ssh ";

export function remoteSessionBase(label: string): string {
  return `${REMOTE_SESSION_PREFIX}${label}`;
}

export function isRemoteSessionName(name: string): boolean {
  return name.startsWith(REMOTE_SESSION_PREFIX);
}

export function isRemoteSession(s: { name: string; remote?: boolean }): boolean {
  return s.remote === true || isRemoteSessionName(s.name);
}
