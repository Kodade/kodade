import type { Terminal } from "@xterm/xterm";
import { WebglAddon } from "@xterm/addon-webgl";

export type RendererKind = "webgl" | "fallback";

export function attachRenderer(term: Terminal): RendererKind {
  try {
    const addon = new WebglAddon();
    addon.onContextLoss(() => {
      addon.dispose();
    });
    term.loadAddon(addon);
    return "webgl";
  } catch {
    return "fallback";
  }
}
