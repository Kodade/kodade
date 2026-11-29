import { nativeBasename, nativeDirname } from "../platform/native-path";

export const REVIEW_TAB_LABEL = "review";
export const KODWORK_TAB_LABEL = "KödWork";

function basename(path: string): string {
  return nativeBasename(path);
}

function parentName(path: string): string {
  const parent = nativeDirname(path);
  return parent && nativeDirname(parent) !== null ? nativeBasename(parent) : "";
}

export function tabLabels(paths: string[]): Record<string, string> {
  const counts = new Map<string, number>();
  for (const p of paths) {
    const b = basename(p);
    counts.set(b, (counts.get(b) ?? 0) + 1);
  }
  const labels: Record<string, string> = {};
  for (const p of paths) {
    const b = basename(p);
    if ((counts.get(b) ?? 0) > 1) {
      const parent = parentName(p);
      labels[p] = parent ? `${b} — ${parent}` : b;
    } else {
      labels[p] = b;
    }
  }
  return labels;
}
