import { describe, expect, it } from "vitest";
import { createPersona } from "./persona";
import { personaDraftInput, personaTaskTitle } from "./persona-run";

describe("personaDraftInput", () => {
  it("maps prompt to outcome and passes the provider through", () => {
    const persona = createPersona("id-1", 1000, {
      providerId: "codex",
      name: "Reviewer",
      prompt: "Keep the diff small and explain the risk.",
      skills: ["code-review"],
      connections: ["c1"],
    });
    expect(personaDraftInput(persona)).toStrictEqual({
      outcome: "Keep the diff small and explain the risk.",
      providerId: "codex",
    });
  });

  it("does not surface skills, connections, or an access level", () => {
    const persona = createPersona("id-2", 1000, {
      providerId: "claude",
      prompt: "",
    });
    const draft = personaDraftInput(persona);
    expect(Object.keys(draft).sort()).toStrictEqual(["outcome", "providerId"]);
  });
});

describe("personaTaskTitle", () => {
  it("titles from the persona name and a stable date, not the prompt", () => {
    const title = personaTaskTitle("Code Reviewer", Date.parse("2026-08-23T14:00:00Z"));
    expect(title).toBe("Code Reviewer — 2026-08-23");
    expect(title).not.toContain("recurring");
  });

  it("falls back to a generic name when the persona name is blank", () => {
    expect(personaTaskTitle("   ", Date.parse("2026-08-23T00:00:00Z"))).toBe(
      "Agent — 2026-08-23",
    );
  });
});
