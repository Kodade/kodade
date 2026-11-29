import { createStore } from "zustand/vanilla";

export type UpdateInfo = {
  version: string;
  notes: string | null;
};

export type UpdateStatus =
  | { phase: "idle" }
  | { phase: "checking" }
  | { phase: "up-to-date" }
  | { phase: "available"; info: UpdateInfo }
  | { phase: "downloading"; info: UpdateInfo; progress: number | null }
  | { phase: "ready"; info: UpdateInfo }
  | { phase: "error"; message: string };

export type DownloadEvent =
  | { event: "Started"; data: { contentLength?: number } }
  | { event: "Progress"; data: { chunkLength: number } }
  | { event: "Finished" };

export type PendingUpdate = {
  version: string;
  body?: string;
  downloadAndInstall(onEvent?: (event: DownloadEvent) => void): Promise<void>;
};

export type UpdateDeps = {
  check(): Promise<PendingUpdate | null>;
  relaunch(): Promise<void>;
};

export type UpdateState = {
  status: UpdateStatus;
  checkForUpdate(options?: { silent?: boolean }): Promise<void>;
  install(): Promise<void>;
  restart(): Promise<void>;
  dismiss(): void;
};

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function createUpdateStore(deps: UpdateDeps) {
  let pending: PendingUpdate | null = null;

  return createStore<UpdateState>((set, get) => ({
    status: { phase: "idle" },

    async checkForUpdate(options = {}) {
      const silent = options.silent ?? false;
      const phase = get().status.phase;
      if (phase === "checking" || phase === "downloading" || phase === "ready") return;

      set({ status: { phase: "checking" } });
      try {
        const update = await deps.check();
        if (!update) {
          pending = null;
          set({ status: silent ? { phase: "idle" } : { phase: "up-to-date" } });
          return;
        }
        pending = update;
        set({
          status: {
            phase: "available",
            info: { version: update.version, notes: update.body ?? null },
          },
        });
      } catch (err) {
        pending = null;
        set({
          status: silent
            ? { phase: "idle" }
            : { phase: "error", message: errorMessage(err) },
        });
      }
    },

    async install() {
      const state = get().status;
      if (state.phase !== "available" || !pending) return;
      const { info } = state;
      const update = pending;

      set({ status: { phase: "downloading", info, progress: null } });
      let downloaded = 0;
      let total = 0;
      try {
        await update.downloadAndInstall((event) => {
          if (event.event === "Started") {
            total = event.data.contentLength ?? 0;
          } else if (event.event === "Progress") {
            downloaded += event.data.chunkLength;
            const progress =
              total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : null;
            set({ status: { phase: "downloading", info, progress } });
          }
        });
        set({ status: { phase: "ready", info } });
      } catch (err) {
        pending = null;
        set({ status: { phase: "error", message: errorMessage(err) } });
      }
    },

    async restart() {
      if (get().status.phase !== "ready") return;
      await deps.relaunch();
    },

    dismiss() {
      pending = null;
      set({ status: { phase: "idle" } });
    },
  }));
}
