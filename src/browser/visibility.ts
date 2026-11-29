import type { BrowserBounds } from "../ipc/contract";

export type BrowserViewportDecision = "idle" | "hide" | "place";

export function browserViewportDecision(
  url: string,
  bounds: BrowserBounds,
  covered: boolean,
): BrowserViewportDecision {
  if (!url) return "idle";
  if (covered) return "hide";
  return bounds.width > 0 && bounds.height > 0 ? "place" : "hide";
}
