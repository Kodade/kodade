import type { DropPosition } from "../ipc/contract";
import { detectMacPlatform } from "../shortcuts/bindings";

type ChatDropTarget = {
  element: HTMLElement;
  onPaths(paths: string[]): void;
};

let chatDropTarget: ChatDropTarget | null = null;

export function setChatDropTarget(
  element: HTMLElement,
  onPaths: (paths: string[]) => void,
): void {
  chatDropTarget = { element, onPaths };
}

export function clearChatDropTarget(element?: HTMLElement): void {
  if (!element || chatDropTarget?.element === element) chatDropTarget = null;
}

export function chatDropHandler(
  position: DropPosition,
  isMac = detectMacPlatform(),
): ((paths: string[]) => void) | null {
  const target = chatDropTarget;
  if (!target) return null;

  const scale = isMac ? 1 : window.devicePixelRatio || 1;
  const x = position.x / scale;
  const y = position.y / scale;
  const rect = target.element.getBoundingClientRect();
  const inside = x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
  return inside ? target.onPaths : null;
}
