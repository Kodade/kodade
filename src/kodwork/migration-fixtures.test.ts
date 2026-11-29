import { describe, expect, it } from "vitest";
import { parsePersistedTask } from "./model";
import { MIGRATION_FIXTURES } from "./fixtures";

describe("KödWork persisted-task migration guard", () => {
  it("has recorded fixtures to guard", () => {
    expect(MIGRATION_FIXTURES.length).toBeGreaterThan(0);
  });

  for (const { name, input, expected } of MIGRATION_FIXTURES) {
    it(`parses ${name} exactly as recorded`, () => {
      const parsed = parsePersistedTask(JSON.stringify(input));
      expect(parsed).toStrictEqual(expected);
    });
  }
});
