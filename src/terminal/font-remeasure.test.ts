import { describe, expect, it } from "vitest";
import { forceFontRemeasure } from "./font-remeasure";

function skipUnchangedTerm(initial: string) {
  let family = initial;
  const changes: string[] = [];
  return {
    changes,
    options: {
      get fontFamily() {
        return family;
      },
      set fontFamily(value: string) {
        if (family === value) return;
        family = value;
        changes.push(value);
      },
    },
  };
}

describe("forceFontRemeasure", () => {
  it("fires a change when the setter skips unchanged values, and restores the family", () => {
    const term = skipUnchangedTerm('"JetBrains Mono", monospace');
    forceFontRemeasure(term);
    expect(term.changes).toHaveLength(2);
    expect(term.options.fontFamily).toBe('"JetBrains Mono", monospace');
  });

  it("still changes twice when the family is already the temporary value", () => {
    const term = skipUnchangedTerm("monospace");
    forceFontRemeasure(term);
    expect(term.changes).toHaveLength(2);
    expect(term.options.fontFamily).toBe("monospace");
  });
});
