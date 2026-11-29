import { describe, expect, it } from "vitest";
import css from "../styles.css?raw";
import { CHROME_VARS, CSS_VARS } from "./applier";
import { CHROME_KEYS, UI_KEYS } from "./schema";
import { kodadeDark } from "./kodade-dark";
import { kodadeLight } from "./kodade-light";

function block(source: string, opener: string): string {
  const start = source.indexOf(opener);
  expect(start, `${opener} block exists`).toBeGreaterThanOrEqual(0);
  let depth = 0;
  for (let i = source.indexOf("{", start); i < source.length; i++) {
    if (source[i] === "{") depth++;
    if (source[i] === "}" && --depth === 0) {
      return source.slice(source.indexOf("{", start) + 1, i);
    }
  }
  throw new Error(`${opener} block is not closed`);
}

function declarations(body: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    out.set(m[1], m[2].trim());
  }
  return out;
}

const themeBlock = declarations(block(css, "@theme"));
const lightBlock = declarations(
  block(block(css, "@media (prefers-color-scheme: light)"), ":root"),
);

function fallback(value: string | undefined): { variable: string; value: string } {
  const m = /^var\((--[\w-]+),\s*([^)]+)\)$/.exec(value ?? "");
  expect(m, `"${value}" is var(--kd-*, fallback)`).not.toBeNull();
  return { variable: m![1], value: m![2].trim() };
}

describe("styles.css stays in step with the Ködade themes", () => {
  it.each(UI_KEYS)("@theme color fallback for ui.%s equals Ködade Dark", (key) => {
    const name = `--color-${CSS_VARS[key].replace("--kd-", "")}`;
    const parsed = fallback(themeBlock.get(name));
    expect(parsed.variable).toBe(CSS_VARS[key]);
    expect(parsed.value.toLowerCase()).toBe(kodadeDark.ui[key].toLowerCase());
  });

  it.each(CHROME_KEYS)("@theme radius fallback for chrome.%s equals Ködade Dark", (key) => {
    const name = `--radius-${CHROME_VARS[key].replace("--kd-radius-", "")}`;
    const parsed = fallback(themeBlock.get(name));
    expect(parsed.variable).toBe(CHROME_VARS[key]);
    expect(parsed.value).toBe(kodadeDark.chrome[key]);
  });

  it("the bare --radius follows the small radius", () => {
    expect(fallback(themeBlock.get("--radius"))).toEqual(
      fallback(themeBlock.get("--radius-sm")),
    );
  });

  it("the light-scheme block defines exactly the ui tokens and equals Ködade Light", () => {
    expect([...lightBlock.keys()].sort()).toEqual(
      UI_KEYS.map((key) => CSS_VARS[key]).sort(),
    );
    for (const key of UI_KEYS) {
      expect(lightBlock.get(CSS_VARS[key])?.toLowerCase()).toBe(
        kodadeLight.ui[key].toLowerCase(),
      );
    }
  });

  it("both themes share one radius scale, so the single light block needs no radii", () => {
    expect(kodadeLight.chrome).toEqual(kodadeDark.chrome);
  });
});

describe("ANSI values held apart from the ui tokens on purpose", () => {
  it("Ködade Dark ANSI white is not ui.text", () => {
    expect(kodadeDark.terminal.ansi.white).toBe("#bfc5da");
    expect(kodadeDark.terminal.ansi.white).not.toBe(kodadeDark.ui.text);
  });

  it("Ködade Light ANSI brightBlack is not ui.textDim", () => {
    expect(kodadeLight.terminal.ansi.brightBlack).toBe("#5f6478");
    expect(kodadeLight.terminal.ansi.brightBlack).not.toBe(kodadeLight.ui.textDim);
  });
});
