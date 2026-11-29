import { externalUrls as tauriExternalUrls } from "../ipc/transport";

export function isAllowedExternalUrl(value: string): boolean {
  try {
    const protocol = new URL(value).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

export function rawAllowedAnchorHref(link: HTMLAnchorElement): string | null {
  const href = link.getAttribute("href");
  return href && isAllowedExternalUrl(href) ? href : null;
}

export async function openMarkdownLink(value: string): Promise<void> {
  if (!isAllowedExternalUrl(value)) return;
  await tauriExternalUrls.openUrl(value);
}
