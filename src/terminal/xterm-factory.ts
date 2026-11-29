import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import type { PtyIpc } from "../ipc/contract";
import { attachRenderer } from "./renderer";
import { TerminalSession } from "./session";
import type { TerminalFactory } from "./registry";
import { shouldInterceptXtermKey } from "../shortcuts/interception";
import { monoFontFamily } from "../platform/fonts";
import { createTerminalWebLinksAddon } from "./web-links";
import { forceFontRemeasure } from "./font-remeasure";

export type XtermFactoryOpts = {
  onSessionDead?: (id: string, code: number | null) => void;
  onSessionOutput?: (id: string) => void;
};

export function createXtermFactory(
  ipc: PtyIpc,
  opts: XtermFactoryOpts = {},
): TerminalFactory {
  return ({ id, cwd }) => {
    const host = document.createElement("div");
    host.className = "h-full w-full p-2";

    const term = new Terminal({
      scrollback: 10000,
      fontFamily: monoFontFamily(),
      fontSize: 13,
      theme: { background: "#0c0c0f" },
      cursorBlink: true,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(createTerminalWebLinksAddon());

    term.attachCustomKeyEventHandler((e) => {
      if (e.type === "keydown" && shouldInterceptXtermKey(e)) return false;
      return true;
    });

    term.open(host);

    const session = new TerminalSession(ipc, term, {
      id,
      cwd,
      cols: term.cols,
      rows: term.rows,
      onExit: (code) => {
        if (code !== null) term.write("\r\n[process exited]\r\n");
        opts.onSessionDead?.(id, code);
      },
      onOutput: () => opts.onSessionOutput?.(id),
    });

    const dataSub = term.onData((data) => void session.input(data));
    const ready = session.start();
    void ready.catch((err) => {
      console.error("kodade: shell failed to start:", err);
      if (session.state === "disposed") return;
      term.write(
        `\r\ncould not start shell in ${cwd || "home"} — folder missing or unreadable\r\n(${String(err)})\r\n`,
      );
    });

    let rafId = 0;
    let rendererAttached = false;
    const ro = new ResizeObserver(() => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        if (host.clientWidth === 0 || host.clientHeight === 0) return;
        if (!rendererAttached) {
          rendererAttached = true;
          attachRenderer(term);
        }
        fit.fit();
        void session.resize(term.cols, term.rows);
      });
    });
    ro.observe(host);

    let fontDisposed = false;
    void document.fonts.load('13px "JetBrains Mono"').then(() => {
      if (fontDisposed || host.clientWidth === 0) return;
      forceFontRemeasure(term);
      fit.fit();
      void session.resize(term.cols, term.rows);
    });

    return {
      host,
      ready,
      focus: () => term.focus(),
      paste: (data: string) => session.input(data),
      write: (data: string) => session.command(data),
      bracketedPasteMode: () => term.modes.bracketedPasteMode,
      setTheme: (theme) => {
        term.options.theme = theme;
      },
      dispose: async () => {
        fontDisposed = true;
        if (rafId) cancelAnimationFrame(rafId);
        ro.disconnect();
        dataSub.dispose();
        await session.dispose();
        term.dispose();
      },
    };
  };
}
