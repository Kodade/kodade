import { escapeTerminalControls } from "../../src/local/tools";

export function approvalBanner(preview: string): string {
  return `\n[tool approval]\n${escapeTerminalControls(preview)}\n`;
}
