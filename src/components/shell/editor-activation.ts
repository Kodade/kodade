export interface TabActivationState {
  openIntentCount: number;
}

export function isEditorOpenIntent(
  next: TabActivationState,
  prev: TabActivationState,
): boolean {
  return next.openIntentCount !== prev.openIntentCount;
}
