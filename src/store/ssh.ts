import { createStore } from "zustand/vanilla";
import type { SshIpc } from "../ipc/contract";
import type { RemoteTarget, SshHost } from "../ssh/model";
import { remoteTargetKey } from "../ssh/model";
import { parseSshConfig } from "../ssh/config";
import { assertHost, quoteRemoteArgv } from "../ssh/command";
import { AVAILABLE_PROVIDERS } from "../providers/catalog";

export type SshDeps = {
  ssh: SshIpc;
  probeTimeoutMs?: number;
};

export type SshStatus = "idle" | "loading" | "ready" | "error";

export type DetectionState =
  | { status: "pending" }
  | { status: "ready" }
  | { status: "failed"; reason: string };

export type TargetDetections = Record<string, Record<string, DetectionState>>;

const PROBE_PROVIDERS = AVAILABLE_PROVIDERS.map((p) => ({
  id: p.id,
  bin: p.remote?.bin ?? p.bin,
}));

const PROBE_TIMEOUT_MS = 8000;

export type SshState = {
  status: SshStatus;
  sshPath?: string;
  sshVersion?: string;
  hosts: SshHost[];
  error?: string;
  detections: TargetDetections;

  init(): Promise<void>;

  detectTarget(target: RemoteTarget): Promise<void>;

  clearDetections(target: RemoteTarget): void;
};

const MAX_INCLUDE_DEPTH = 5;
const MAIN_CONFIG_KEY = "\0main";

export function createSshStore(deps: SshDeps) {
  const probeTimeoutMs = deps.probeTimeoutMs ?? PROBE_TIMEOUT_MS;
  const detectGeneration = new Map<string, number>();

  return createStore<SshState>((set, get) => ({
    status: "idle",
    hosts: [],
    detections: {},

    clearDetections(target: RemoteTarget) {
      const key = remoteTargetKey(target);
      detectGeneration.set(key, (detectGeneration.get(key) ?? 0) + 1);
      set((s) => {
        if (!(key in s.detections)) return {};
        const next = { ...s.detections };
        delete next[key];
        return { detections: next };
      });
    },

    async detectTarget(target: RemoteTarget) {
      const key = remoteTargetKey(target);
      const gen = (detectGeneration.get(key) ?? 0) + 1;
      detectGeneration.set(key, gen);

      let host: string;
      try {
        host = assertHost(target.host);
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        set((s) => ({
          detections: {
            ...s.detections,
            [key]: Object.fromEntries(
              PROBE_PROVIDERS.map((p) => [
                p.id,
                { status: "failed", reason } as DetectionState,
              ]),
            ),
          },
        }));
        return;
      }

      set((s) => ({
        detections: {
          ...s.detections,
          [key]: Object.fromEntries(
            PROBE_PROVIDERS.map((p) => [
              p.id,
              { status: "pending" } as DetectionState,
            ]),
          ),
        },
      }));

      const applyState = (providerId: string, next: DetectionState) => {
        if (detectGeneration.get(key) !== gen) return;
        set((s) => ({
          detections: {
            ...s.detections,
            [key]: { ...(s.detections[key] ?? {}), [providerId]: next },
          },
        }));
      };

      await Promise.all(
        PROBE_PROVIDERS.map(async ({ id, bin }) => {
          try {
            const res = await deps.ssh.exec(
              host,
              quoteRemoteArgv(["command", "-v", bin]),
              probeTimeoutMs,
            );
            const found = res.status === 0 && res.stdout.trim() !== "";
            applyState(
              id,
              found
                ? { status: "ready" }
                : { status: "failed", reason: "not found" },
            );
          } catch (err) {
            applyState(id, {
              status: "failed",
              reason: err instanceof Error ? err.message : String(err),
            });
          }
        }),
      );
    },

    async init() {
      set({ status: "loading", error: undefined });

      let sshPath: string | undefined;
      let sshVersion: string | undefined;
      try {
        const detected = await deps.ssh.detect();
        sshPath = detected.path;
        sshVersion = detected.version;
      } catch (error) {
        set({
          status: "error",
          error: error instanceof Error ? error.message : String(error),
          sshPath: undefined,
          sshVersion: undefined,
          hosts: [],
        });
        return;
      }

      try {
        const hosts = await loadHosts(deps.ssh);
        set({ status: "ready", sshPath, sshVersion, hosts, error: undefined });
      } catch (error) {
        set({
          status: "error",
          sshPath,
          sshVersion,
          hosts: [],
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
  }));
}

function splitTrailingGlob(
  include: string,
): { dir: string; suffix: string } | null {
  if (!include.includes("*") && !include.includes("?")) return null;
  const slash = include.lastIndexOf("/");
  const dir = slash >= 0 ? include.slice(0, slash) : "";
  const pattern = slash >= 0 ? include.slice(slash + 1) : include;
  if (dir.includes("*") || dir.includes("?")) return null;
  if (!pattern.startsWith("*")) return null;
  const suffix = pattern.slice(1);
  if (suffix.includes("*") || suffix.includes("?")) return null;
  return { dir, suffix };
}

async function loadHosts(ssh: SshIpc): Promise<SshHost[]> {
  const visited = new Set<string>();
  const byAlias = new Map<string, SshHost>();
  const order: string[] = [];

  function merge(hosts: SshHost[]) {
    for (const host of hosts) {
      if (byAlias.has(host.alias)) continue;
      byAlias.set(host.alias, host);
      order.push(host.alias);
    }
  }

  async function visit(path: string | undefined, depth: number): Promise<void> {
    const key = path ?? MAIN_CONFIG_KEY;
    if (visited.has(key) || depth > MAX_INCLUDE_DEPTH) return;
    visited.add(key);

    const text = await ssh.readConfig(path);
    if (text === null) return;
    const parsed = parseSshConfig(text);
    merge(parsed.hosts);

    for (const include of parsed.includes) {
      try {
        const glob = splitTrailingGlob(include);
        if (glob) {
          const names = await ssh.listDir(
            glob.dir === "" ? undefined : glob.dir,
          );
          for (const name of names ?? []) {
            if (!name.endsWith(glob.suffix)) continue;
            const path = glob.dir === "" ? name : `${glob.dir}/${name}`;
            await visit(path, depth + 1);
          }
        } else if (!include.includes("*") && !include.includes("?")) {
          await visit(include, depth + 1);
        }
      } catch {
      }
    }
  }

  await visit(undefined, 0);
  return order.map((alias) => byAlias.get(alias)!);
}
