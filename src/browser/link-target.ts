import type { PlatformCapabilities } from "../ipc/contract";
import { browserPaneAvailable } from "../platform/capabilities";

export type ChatLinkTarget = "browser-pane" | "external";

export function chatLinkTarget(
  caps: PlatformCapabilities | null,
): ChatLinkTarget {
  return browserPaneAvailable(caps) ? "browser-pane" : "external";
}
