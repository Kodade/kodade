import type { ITheme } from "@xterm/xterm";

export type TerminalHandle = {
  host: HTMLElement;
  ready: Promise<void>;
  focus(): void;
  paste(data: string): Promise<void>;
  write(data: string): Promise<void>;
  bracketedPasteMode(): boolean;
  setTheme(theme: ITheme): void;
  dispose(): Promise<void>;
};

export type TerminalFactory = (opts: { id: string; cwd: string }) => TerminalHandle;

export class SessionRegistry {
  private entries = new Map<string, TerminalHandle>();
  private theme: ITheme | null = null;

  constructor(private factory: TerminalFactory) {}

  open(id: string, cwd: string): Promise<void> {
    const existing = this.entries.get(id);
    if (existing) return existing.ready;
    const handle = this.factory({ id, cwd });
    handle.host.dataset.terminalSessionId = id;
    if (this.theme) handle.setTheme(this.theme);
    this.entries.set(id, handle);
    return handle.ready;
  }

  setTheme(theme: ITheme): void {
    this.theme = theme;
    for (const entry of this.entries.values()) entry.setTheme(theme);
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  containsNode(node: Node | null): boolean {
    if (!node) return false;
    for (const entry of this.entries.values()) {
      if (entry.host.contains(node)) return true;
    }
    return false;
  }

  ready(id: string): Promise<void> {
    return (
      this.entries.get(id)?.ready ??
      Promise.reject(new Error("terminal session is unavailable"))
    );
  }

  write(id: string, data: string): Promise<void> {
    return (
      this.entries.get(id)?.write(data) ??
      Promise.reject(new Error("terminal session is unavailable"))
    );
  }

  bracketedPasteMode(id: string): boolean {
    return this.entries.get(id)?.bracketedPasteMode() ?? false;
  }

  paste(id: string, data: string): Promise<void> {
    return this.entries.get(id)?.paste(data) ?? Promise.resolve();
  }

  async close(id: string): Promise<void> {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.entries.delete(id);
    entry.host.remove();
    await entry.dispose();
  }

  sync(
    container: HTMLElement,
    visible: string | string[] | null,
    activeId?: string | null,
  ): void {
    const visibleIds = new Set(
      Array.isArray(visible) ? visible : visible ? [visible] : [],
    );
    const focusedId =
      activeId === undefined
        ? Array.isArray(visible)
          ? (visible[0] ?? null)
          : visible
        : activeId;
    for (const [id, entry] of this.entries) {
      if (entry.host.parentElement !== container) container.appendChild(entry.host);
      entry.host.style.display = visibleIds.has(id) ? "" : "none";
      entry.host.dataset.terminalActive = String(id === focusedId);
    }
    if (focusedId) this.entries.get(focusedId)?.focus();
  }

  async closeAll(): Promise<void> {
    const ids = [...this.entries.keys()];
    for (const id of ids) await this.close(id);
  }
}
