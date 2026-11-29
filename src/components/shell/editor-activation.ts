import type { Tab } from "../../store/tabs";

export interface TabActivationState {
  openIntentCount: number;
}

export function isEditorOpenIntent(
  next: TabActivationState,
  prev: TabActivationState,
): boolean {
  return next.openIntentCount !== prev.openIntentCount;
}

export function panelFlagsFor(live: Tab[]): {
  github: boolean;
  review: boolean;
} {
  return {
    github: live.some((tab) => tab.kind === "github"),
    review: live.some((tab) => tab.kind === "review"),
  };
}
