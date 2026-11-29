import { toBase64, fromBase64 } from "./base64";
import type { ExitEvent, OutputEvent, PtyIpc, Unlisten } from "../ipc/contract";

export interface TermSink {
  write(data: Uint8Array): void;
}

export type SessionState = "new" | "starting" | "live" | "exited" | "disposed";

export type SessionOpts = {
  id: string;
  cwd: string;
  cols: number;
  rows: number;
  onExit?: (code: number | null) => void;
  onOutput?: () => void;
};

export class TerminalSession {
  private unlisteners: Unlisten[] = [];
  private _state: SessionState = "new";
  private spawnCompleted = false;
  private pendingResize: { cols: number; rows: number } | null = null;
  private pendingInput: string | null = null;
  readonly id: string;

  constructor(
    private ipc: PtyIpc,
    private term: TermSink,
    private opts: SessionOpts,
  ) {
    this.id = opts.id;
  }

  get state(): SessionState {
    return this._state;
  }

  private get disposed(): boolean {
    return this._state === "disposed";
  }

  async start(): Promise<void> {
    if (this._state !== "new") return;
    this._state = "starting";

    const offOutput = await this.ipc.onOutput((e: OutputEvent) => {
      if (e.id !== this.id || this.disposed) return;
      this.opts.onOutput?.();
      this.term.write(fromBase64(e.data));
    });
    if (this.disposed) {
      offOutput();
      return;
    }
    this.unlisteners.push(offOutput);

    const offExit = await this.ipc.onExit((e: ExitEvent) => {
      if (e.id !== this.id || this.disposed) return;
      this._state = "exited";
      this.opts.onExit?.(e.code);
    });
    if (this.disposed) {
      offExit();
      return;
    }
    this.unlisteners.push(offExit);

    try {
      await this.ipc.spawn({
        id: this.id,
        cwd: this.opts.cwd,
        cols: this.opts.cols,
        rows: this.opts.rows,
      });
    } catch (err) {
      if (!this.disposed) {
        this._state = "exited";
        this.opts.onExit?.(null);
      }
      throw err;
    }
    this.spawnCompleted = true;

    if (this.disposed) {
      await this.killQuietly();
      return;
    }

    if (this._state === "starting") {
      if (this.pendingResize) {
        const { cols, rows } = this.pendingResize;
        this.pendingResize = null;
        await this.ipc
          .resize({ id: this.id, cols, rows })
          .catch((err) => this.reportUnlessGone(err));
      }
      while (this.pendingInput && (this._state as SessionState) === "starting") {
        const data = this.pendingInput;
        this.pendingInput = null;
        await this.ipc
          .write({ id: this.id, data: toBase64(data) })
          .catch((err) => this.reportUnlessGone(err));
      }
      if ((this._state as SessionState) === "starting") this._state = "live";
    }
  }

  input(data: string): Promise<void> {
    if (this._state === "new" || this._state === "starting") {
      this.pendingInput = (this.pendingInput ?? "") + data;
      return Promise.resolve();
    }
    if (this._state !== "live") return Promise.resolve();
    return this.ipc
      .write({ id: this.id, data: toBase64(data) })
      .catch((err) => this.reportUnlessGone(err));
  }

  command(data: string): Promise<void> {
    if (this._state !== "live") {
      return Promise.reject(new Error("terminal session is not ready"));
    }
    return this.ipc.write({ id: this.id, data: toBase64(data) });
  }

  resize(cols: number, rows: number): Promise<void> {
    if (this._state !== "live") {
      this.pendingResize = { cols, rows };
      return Promise.resolve();
    }
    return this.ipc
      .resize({ id: this.id, cols, rows })
      .catch((err) => this.reportUnlessGone(err));
  }

  private reportUnlessGone(err: unknown): void {
    if (String(err).includes("no such pty")) return;
    console.error(`kodade: pty ${this.id}:`, err);
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this._state = "disposed";
    for (const off of this.unlisteners) off();
    this.unlisteners = [];
    if (this.spawnCompleted) await this.killQuietly();
  }

  private async killQuietly(): Promise<void> {
    try {
      await this.ipc.kill({ id: this.id });
    } catch {
    }
  }
}
