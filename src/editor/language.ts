import { languages } from "@codemirror/language-data";
import type { Extension } from "@codemirror/state";
import { nativeBasename } from "../platform/native-path";

const EXT_TO_LANG: Record<string, string> = {
  ts: "TypeScript",
  tsx: "TSX",
  js: "JavaScript",
  jsx: "JSX",
  mjs: "JavaScript",
  cjs: "JavaScript",
  json: "JSON",
  rs: "Rust",
  py: "Python",
  css: "CSS",
  html: "HTML",
  htm: "HTML",
  md: "Markdown",
  markdown: "Markdown",
  yaml: "YAML",
  yml: "YAML",
  toml: "TOML",
  sh: "Shell",
  bash: "Shell",
  zsh: "Shell",
};

function extensionOf(path: string): string {
  const base = nativeBasename(path);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

export type ViewerKind = "image" | "pdf";

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg"]);

export function viewerKind(path: string): ViewerKind | null {
  const ext = extensionOf(path);
  if (IMAGE_EXTS.has(ext)) return "image";
  return ext === "pdf" ? "pdf" : null;
}

export async function loadLanguage(path: string): Promise<Extension | null> {
  const name = EXT_TO_LANG[extensionOf(path)];
  if (!name) return null;
  const desc = languages.find((l) => l.name === name);
  if (!desc) return null;
  try {
    const support = await desc.load();
    return support.extension;
  } catch {
    return null;
  }
}
