import { createStore } from "zustand/vanilla";
import type { SshIpc } from "../ipc/contract";
import type { RemoteTarget } from "../ssh/model";
import { remoteTargetKey } from "../ssh/model";
import { assertHost, buildRemoteListArgv, buildRemotePreviewArgv } from "../ssh/command";
import { parseRemoteFind, type RemoteListing } from "../ssh/remoteTree";

export type RemoteFilesDeps = {
  ssh: SshIpc;
  listTimeoutMs?: number;
  previewTimeoutMs?: number;
  previewByteCap?: number;
};

const MAX_DEPTH = 4;
const ENTRY_CAP = 2000;
const PREVIEW_BYTE_CAP = 262_144;
const LIST_TIMEOUT_MS = 15_000;
const PREVIEW_TIMEOUT_MS = 10_000;

export type ListingState =
  | { status: "pending" }
  | { status: "ready"; listing: RemoteListing }
  | { status: "failed"; reason: string }
  | { status: "unsupported" };

export type PreviewState =
  | { status: "pending" }
  | { status: "ready"; content: string; truncated: boolean }
  | { status: "binary" }
  | { status: "failed"; reason: string };

export type RemoteFilesState = {
  listings: Record<string, ListingState>;
  previews: Record<string, PreviewState>;

  listTarget(target: RemoteTarget): Promise<void>;
  clearListing(target: RemoteTarget): void;
  fetchPreview(host: string, path: string): Promise<void>;
  clearPreview(host: string, path: string): void;
};

export function sliceUtf8(text: string, byteCap: number): string {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= byteCap) return text;
  let end = byteCap;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--;
  return new TextDecoder().decode(bytes.subarray(0, end));
}

export function createRemoteFilesStore(deps: RemoteFilesDeps) {
  const listTimeoutMs = deps.listTimeoutMs ?? LIST_TIMEOUT_MS;
  const previewTimeoutMs = deps.previewTimeoutMs ?? PREVIEW_TIMEOUT_MS;
  const previewByteCap = deps.previewByteCap ?? PREVIEW_BYTE_CAP;
  const listGeneration = new Map<string, number>();
  const previewGeneration = new Map<string, number>();

  return createStore<RemoteFilesState>((set) => ({
    listings: {},
    previews: {},

    async listTarget(target: RemoteTarget) {
      const key = remoteTargetKey(target);
      const gen = (listGeneration.get(key) ?? 0) + 1;
      listGeneration.set(key, gen);

      const apply = (next: ListingState) => {
        if (listGeneration.get(key) !== gen) return;
        set((s) => ({ listings: { ...s.listings, [key]: next } }));
      };
      apply({ status: "pending" });

      let host: string;
      try {
        host = assertHost(target.host);
      } catch (err) {
        apply({ status: "failed", reason: err instanceof Error ? err.message : String(err) });
        return;
      }

      try {
        const res = await deps.ssh.exec(
          host,
          buildRemoteListArgv(target.path, MAX_DEPTH, ENTRY_CAP),
          listTimeoutMs,
        );
        if (res.status === 127) {
          apply({ status: "unsupported" });
          return;
        }
        if (res.status !== 0) {
          apply({ status: "failed", reason: res.stderr.trim() || `find exited ${res.status}` });
          return;
        }
        const listing = parseRemoteFind(target.path, res.stdout, ENTRY_CAP);
        apply({
          status: "ready",
          listing: { ...listing, truncated: listing.truncated || res.truncated },
        });
      } catch (err) {
        apply({ status: "failed", reason: err instanceof Error ? err.message : String(err) });
      }
    },

    async fetchPreview(rawHost: string, path: string) {
      const previewKey = `${rawHost}\0${path}`;
      const gen = (previewGeneration.get(previewKey) ?? 0) + 1;
      previewGeneration.set(previewKey, gen);

      const apply = (next: PreviewState) => {
        if (previewGeneration.get(previewKey) !== gen) return;
        set((s) => ({ previews: { ...s.previews, [previewKey]: next } }));
      };
      apply({ status: "pending" });

      let host: string;
      try {
        host = assertHost(rawHost);
      } catch (err) {
        apply({ status: "failed", reason: err instanceof Error ? err.message : String(err) });
        return;
      }

      try {
        const res = await deps.ssh.exec(
          host,
          buildRemotePreviewArgv(path, previewByteCap),
          previewTimeoutMs,
        );
        if (res.status !== 0) {
          apply({ status: "failed", reason: res.stderr.trim() || `read exited ${res.status}` });
          return;
        }
        if (res.stdoutLossy || res.stdout.includes("\0")) {
          apply({ status: "binary" });
          return;
        }
        const content = sliceUtf8(res.stdout, previewByteCap);
        const truncated = content.length < res.stdout.length || res.truncated;
        apply({ status: "ready", content, truncated });
      } catch (err) {
        apply({ status: "failed", reason: err instanceof Error ? err.message : String(err) });
      }
    },

    clearListing(target: RemoteTarget) {
      const key = remoteTargetKey(target);
      listGeneration.set(key, (listGeneration.get(key) ?? 0) + 1);
      set((s) => {
        if (!(key in s.listings)) return {};
        const next = { ...s.listings };
        delete next[key];
        return { listings: next };
      });
    },

    clearPreview(host: string, path: string) {
      const previewKey = `${host}\0${path}`;
      previewGeneration.set(previewKey, (previewGeneration.get(previewKey) ?? 0) + 1);
      set((s) => {
        if (!(previewKey in s.previews)) return {};
        const next = { ...s.previews };
        delete next[previewKey];
        return { previews: next };
      });
    },
  }));
}

