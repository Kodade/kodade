import { WebLinksAddon } from "@xterm/addon-web-links";
import { isAllowedExternalUrl } from "../markdown/links";
import { externalUrls } from "../ipc/transport";
import { detectMacPlatform } from "../shortcuts/bindings";

export function hasLinkModifier(
  event: MouseEvent,
  isMac = detectMacPlatform(),
): boolean {
  return isMac ? event.metaKey : event.ctrlKey;
}

export function createTerminalWebLinksAddon(
  openUrl: (url: string) => Promise<void> = externalUrls.openUrl,
  isMac = detectMacPlatform(),
): WebLinksAddon {
  return new WebLinksAddon((event, uri) => {
    if (!hasLinkModifier(event, isMac)) return;
    if (!isAllowedExternalUrl(uri)) return;
    void openUrl(uri);
  });
}
