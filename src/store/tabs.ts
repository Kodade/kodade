import { developmentFeatureEnabled } from "../release/manifest";

export type Tab =
  | { kind: "file"; path: string }
  | { kind: "github" }
  | { kind: "browser"; url: string }
  | { kind: "review" }
  | { kind: "remote-files"; host: string; path: string }
  | { kind: "remote-preview"; host: string; path: string }
  | { kind: "kodwork"; taskId: string };

export const GITHUB_TAB_ENCODING = "github:";
export const BROWSER_TAB_PREFIX = "browser:";
export const REVIEW_TAB_PREFIX = "review:";
export const REMOTE_FILES_TAB_PREFIX = "remote-files:";
export const REMOTE_PREVIEW_TAB_PREFIX = "remote-preview:";
export const KODWORK_TAB_PREFIX = "kodwork:";

export function encodeTab(tab: Tab): string {
  if (tab.kind === "file") return tab.path;
  if (tab.kind === "browser") return `${BROWSER_TAB_PREFIX}${tab.url}`;
  if (tab.kind === "review") return REVIEW_TAB_PREFIX;
  if (tab.kind === "remote-files") return `${REMOTE_FILES_TAB_PREFIX}${tab.host}\0${tab.path}`;
  if (tab.kind === "remote-preview") return `${REMOTE_PREVIEW_TAB_PREFIX}${tab.host}\0${tab.path}`;
  if (tab.kind === "kodwork") return `${KODWORK_TAB_PREFIX}${tab.taskId}`;
  return GITHUB_TAB_ENCODING;
}

function splitRemoteBody(body: string): { host: string; path: string } | null {
  const sep = body.indexOf("\0");
  if (sep === -1) return null;
  const host = body.slice(0, sep);
  const path = body.slice(sep + 1);
  if (!host || !path) return null;
  return { host, path };
}

export function decodeTab(value: string): Tab | null {
  if (!value) return null;
  if (value === GITHUB_TAB_ENCODING) return { kind: "github" };
  if (value.startsWith(BROWSER_TAB_PREFIX)) {
    if (!developmentFeatureEnabled("browser")) return null;
    return { kind: "browser", url: value.slice(BROWSER_TAB_PREFIX.length) };
  }
  if (value.startsWith("harness:")) return null;
  if (value.startsWith("memory:")) return null;
  if (value.startsWith(REVIEW_TAB_PREFIX)) {
    return value === REVIEW_TAB_PREFIX ? { kind: "review" } : null;
  }
  if (value.startsWith(REMOTE_FILES_TAB_PREFIX)) {
    return null;
  }
  if (value.startsWith(REMOTE_PREVIEW_TAB_PREFIX)) {
    const parsed = splitRemoteBody(value.slice(REMOTE_PREVIEW_TAB_PREFIX.length));
    return parsed ? { kind: "remote-preview", ...parsed } : null;
  }
  if (value.startsWith(KODWORK_TAB_PREFIX)) {
    if (!developmentFeatureEnabled("work")) return null;
    const taskId = value.slice(KODWORK_TAB_PREFIX.length);
    return taskId ? { kind: "kodwork", taskId } : null;
  }
  return { kind: "file", path: value };
}

export function encodeTabs(tabs: Tab[]): string[] {
  return tabs.map(encodeTab);
}

export function decodeTabs(values: string[]): Tab[] {
  const seen = new Set<string>();
  let sawBrowser = false;
  const tabs: Tab[] = [];
  for (const value of values) {
    const tab = decodeTab(value);
    if (!tab) continue;
    const key = encodeTab(tab);
    if (seen.has(key) || (tab.kind === "browser" && sawBrowser)) continue;
    seen.add(key);
    if (tab.kind === "browser") sawBrowser = true;
    tabs.push(tab);
  }
  return tabs;
}

export function tabsEqual(a: Tab | null, b: Tab | null): boolean {
  if (a === null || b === null) return a === b;
  return encodeTab(a) === encodeTab(b);
}
