import { createStore } from "zustand/vanilla";
import type { PlatformCapabilities } from "../ipc/contract";
import { isTauriRuntime } from "../ipc/transport";
import { developmentFeatureEnabled } from "../release/manifest";

export type CapabilitiesState = {
  capabilities: PlatformCapabilities | null;
  setCapabilities(capabilities: PlatformCapabilities): void;
};

export const capabilitiesStore = createStore<CapabilitiesState>((set) => ({
  capabilities: null,
  setCapabilities: (capabilities) => set({ capabilities }),
}));

export function canPickFolder(caps: PlatformCapabilities | null): boolean {
  return caps ? caps.pickFolder : true;
}
export function canRevealInOs(caps: PlatformCapabilities | null): boolean {
  return caps ? caps.revealInOs : true;
}
function canUseBrowserPane(caps: PlatformCapabilities | null): boolean {
  return caps ? caps.browser : true;
}

export function browserPaneAvailable(
  caps: PlatformCapabilities | null,
): boolean {
  return developmentFeatureEnabled("browser") && canUseBrowserPane(caps);
}

export function canConfigureMemoryMcp(caps: PlatformCapabilities | null): boolean {
  return isTauriRuntime() && caps === null;
}
