import {
  BINDINGS,
  detectMacPlatform,
  isShortcutCaptureActive,
  PUSH_TO_TALK_IDS,
  type ActionId,
  type ShortcutActions,
} from "./bindings";
import { matchEvent, type KeyEventLike } from "./match";

export type DispatcherDeps = {
  actions: ShortcutActions & { cancelVoice?(): void };
  isTerminalFocused: (target: EventTarget | null) => boolean;
  isEditorFocused?: (target: EventTarget | null) => boolean;
  isMac?: boolean;
};

export function handleKeydown(
  e: KeyboardEvent,
  deps: DispatcherDeps,
): string | null {
  if (isShortcutCaptureActive()) return null;

  const isMac = deps.isMac ?? detectMacPlatform();
  const terminalFocused = deps.isTerminalFocused(e.target);
  const event: KeyEventLike = {
    key: e.key,
    code: e.code,
    repeat: e.repeat,
    metaKey: e.metaKey,
    ctrlKey: e.ctrlKey,
    altKey: e.altKey,
    shiftKey: e.shiftKey,
  };

  const id = matchEvent(event, { isMac, terminalFocused });
  if (!id) return null;

  const binding = BINDINGS.find((b) => b.id === id);
  if (!binding) return null;

  if (id === "save-file" && deps.isEditorFocused?.(e.target)) return null;

  e.preventDefault();
  e.stopPropagation();
  binding.run(deps.actions);
  return id;
}

export type HeldPtt = {
  id: ActionId;
  code?: string;
  key: string;
};

function normalizeKey(key: string): string {
  return key.length === 1 ? key.toLowerCase() : key;
}

export function handleKeyup(
  e: KeyboardEvent,
  deps: DispatcherDeps,
  heldPtt: HeldPtt | null,
): HeldPtt | null {
  if (!heldPtt) return null;
  const releasedHeldKey = heldPtt.code
    ? e.code === heldPtt.code
    : normalizeKey(e.key) === heldPtt.key;
  if (!releasedHeldKey) return heldPtt;
  e.preventDefault();
  e.stopPropagation();
  deps.actions.stopVoice();
  return null;
}

export function installShortcuts(deps: DispatcherDeps): () => void {
  let heldPtt: HeldPtt | null = null;
  const onKeydown = (e: KeyboardEvent) => {
    const id = handleKeydown(e, deps);
    if (id && PUSH_TO_TALK_IDS.includes(id as ActionId)) {
      heldPtt = {
        id: id as ActionId,
        code: e.code || undefined,
        key: normalizeKey(e.key),
      };
    }
  };
  const onKeyup = (e: KeyboardEvent) => {
    heldPtt = handleKeyup(e, deps, heldPtt);
  };
  const onCaptureAbandoned = () => {
    heldPtt = null;
    deps.actions.cancelVoice?.();
  };
  const onVisibilityChange = () => {
    if (document.visibilityState === "hidden") onCaptureAbandoned();
  };
  window.addEventListener("keydown", onKeydown, { capture: true });
  window.addEventListener("keyup", onKeyup, { capture: true });
  window.addEventListener("blur", onCaptureAbandoned);
  document.addEventListener("visibilitychange", onVisibilityChange);
  return () => {
    window.removeEventListener("keydown", onKeydown, { capture: true });
    window.removeEventListener("keyup", onKeyup, { capture: true });
    window.removeEventListener("blur", onCaptureAbandoned);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  };
}
