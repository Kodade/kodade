import { createStore } from "zustand/vanilla";
import type { LocalIpc, ProviderIpc } from "../ipc/contract";
import { FEATURES } from "../license/features";
import {
  DEFAULT_LOCAL_ENDPOINT,
  normalizeEndpointBaseURL,
  type LocalBackendOption,
} from "../local/models";
import { PROVIDERS, versionToken, type Provider } from "./catalog";

export type ProviderStatus = {
  status: "unknown" | "installed" | "missing";
  version: string | null;
};

export type LaunchFn = (command: string, base: string) => Promise<void>;

export type ProviderLaunchOptions = {
  localBackend?: LocalBackendOption;
};

export type ProviderDeps = {
  ipc: ProviderIpc;
  local?: Pick<LocalIpc, "start" | "status">;
  launch: LaunchFn;
  hasFeature?: (feature: string) => boolean;
  providers?: Provider[];
  isDesktop?: boolean;
  isRemoteProject?: () => boolean;
};

export type ProvidersState = {
  providers: Provider[];
  statuses: Record<string, ProviderStatus>;
  detecting: boolean;
  launchingProviderId: string | null;
  launchError: string | null;

  detectAll(): Promise<void>;
  launch(id: string, options?: ProviderLaunchOptions): Promise<void>;
};

export function createProvidersStore(deps: ProviderDeps) {
  const providers = deps.providers ?? PROVIDERS;
  const isDesktop = deps.isDesktop ?? true;
  const hasFeature = deps.hasFeature ?? (() => false);
  let detectRun = 0;

  return createStore<ProvidersState>((set, get) => ({
    providers,
    statuses: Object.fromEntries(
      providers.map((p) => [
        p.id,
        { status: "unknown", version: null } as ProviderStatus,
      ]),
    ),
    detecting: false,
    launchingProviderId: null,
    launchError: null,

    async detectAll() {
      const run = ++detectRun;
      set({ detecting: true });
      const results = await Promise.all(
        providers.map(async (p): Promise<[string, ProviderStatus]> => {
          try {
            const bin = !isDesktop && p.remote ? p.remote.bin : p.bin;
            const raw = await deps.ipc.detect(bin);
            if (p.id === "kodade-local") {
              if (!isDesktop) {
                return raw
                  ? [p.id, { status: "installed", version: versionToken(raw) }]
                  : [p.id, { status: "missing", version: null }];
              }
              const daemon = await deps.local?.status();
              const usableDaemon =
                (daemon?.running || daemon?.binaryPath) && daemon?.cliPath;
              return raw && usableDaemon
                ? [
                    p.id,
                    {
                      status: "installed",
                      version: `node ${versionToken(raw)}`,
                    },
                  ]
                : [p.id, { status: "missing", version: null }];
            }
            return raw
              ? [p.id, { status: "installed", version: versionToken(raw) }]
              : [p.id, { status: "missing", version: null }];
          } catch {
            return [p.id, { status: "missing", version: null }];
          }
        }),
      );
      if (run !== detectRun) return;
      set({ statuses: Object.fromEntries(results), detecting: false });
    },

    async launch(id: string, options?: ProviderLaunchOptions) {
      const provider = get().providers.find((p) => p.id === id);
      if (!provider) return;
      if (get().statuses[id]?.status !== "installed") return;
      const selectedLocalBackend =
        provider.id === "kodade-local"
          ? (options?.localBackend ?? DEFAULT_LOCAL_ENDPOINT)
          : null;
      if (
        selectedLocalBackend &&
        !selectedLocalBackend.local &&
        !hasFeature(FEATURES.localMultiBox)
      ) {
        set({
          launchingProviderId: null,
          launchError:
            "Remote KödLocal backends require Ködade Pro (local.multibox).",
        });
        return;
      }
      set({ launchingProviderId: id, launchError: null });
      try {
        if (provider.id === "kodade-local") {
          const selected = selectedLocalBackend ?? DEFAULT_LOCAL_ENDPOINT;
          const baseURL = normalizeEndpointBaseURL(selected.baseURL);
          if (!baseURL) throw new Error("KödLocal backend URL is invalid");

          let command: string;
          if (!isDesktop || deps.isRemoteProject?.()) {
            const remoteLaunch = provider.remote?.launch ?? provider.launch;
            command = `${remoteLaunch} --base-url ${quoteForTerminal(baseURL)}`;
          } else {
            const current = await deps.local?.status();
            const daemon = selected.local
              ? current?.running
                ? current
                : await deps.local?.start()
              : current;
            if (!daemon?.cliPath)
              throw new Error("KödLocal chat CLI bundle was not found");
            const resolvedBaseURL = selected.local
              ? `http://127.0.0.1:${daemon.port}`
              : baseURL;
            command = `node ${quoteForTerminal(daemon.cliPath)} --base-url ${quoteForTerminal(resolvedBaseURL)}`;
          }
          await deps.launch(command, provider.id);
        } else {
          await deps.launch(provider.launch, provider.id);
        }
        set({ launchingProviderId: null });
      } catch (error) {
        const detail =
          error instanceof Error
            ? error.message
            : typeof error === "string"
              ? error
              : "";
        set({
          launchingProviderId: null,
          launchError:
            provider.id === "kodade-local" && detail
              ? `Could not start ${provider.name}. ${detail}`
              : `Could not start ${provider.name}. Try again or open a terminal and run ${provider.launch}.`,
        });
      }
    },
  }));
}

function quoteForTerminal(path: string): string {
  return `"${path.replace(/([\\"`$])/g, "\\$1")}"`;
}
