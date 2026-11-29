import { describe, expect, it } from "vitest";
import {
  DEFAULT_SIZES,
  PANEL_IDS,
  isPaneSizes,
  layoutToSizes,
  shouldPersistLayout,
  sizesToLayout,
  sizesToRestoredLayout,
} from "./layout";

describe("isPaneSizes", () => {
  it("accepts four non-negative sizes summing to about 100", () => {
    expect(isPaneSizes(DEFAULT_SIZES)).toBe(true);
    expect(isPaneSizes([0, 54, 16, 30])).toBe(true);
  });

  it("rejects other lengths, negatives, non-finite values, and wrong sums", () => {
    expect(isPaneSizes([50, 50])).toBe(false);
    expect(isPaneSizes([-10, 60, 20, 30])).toBe(false);
    expect(isPaneSizes([Number.NaN, 40, 16, 30])).toBe(false);
    expect(isPaneSizes([10, 10, 10, 10])).toBe(false);
    expect(isPaneSizes({ sidebar: 14 })).toBe(false);
  });
});

describe("layout helpers", () => {
  it("sizesToLayout maps a saved array onto panel ids in order", () => {
    const layout = sizesToLayout([10, 50, 15, 25]);
    expect(layout).toEqual({ sidebar: 10, terminal: 50, files: 15, editor: 25 });
    expect(Object.keys(layout)).toEqual(["sidebar", "terminal", "editor", "files"]);
  });

  it("sizesToLayout falls back to defaults for missing or wrong-length input", () => {
    const fromDefaults = sizesToLayout(undefined);
    const fromDefaultsExplicit: Record<string, number> = {};
    Object.assign(fromDefaultsExplicit, {
      sidebar: DEFAULT_SIZES[0],
      terminal: DEFAULT_SIZES[1],
      editor: DEFAULT_SIZES[3],
      files: DEFAULT_SIZES[2],
    });
    expect(fromDefaults).toEqual(fromDefaultsExplicit);
    expect(sizesToLayout([1, 2])).toEqual(fromDefaultsExplicit);
  });

  it("layoutToSizes returns the array in panel order", () => {
    const sizes = layoutToSizes({ editor: 25, sidebar: 10, files: 15, terminal: 50 });
    expect(sizes).toEqual([10, 50, 15, 25]);
  });

  it("layoutToSizes substitutes a default for any panel missing from the map", () => {
    const sizes = layoutToSizes({ sidebar: 10, terminal: 50 });
    expect(sizes).toEqual([10, 50, DEFAULT_SIZES[2], DEFAULT_SIZES[3]]);
  });

  it("defaults sum to 100", () => {
    expect(DEFAULT_SIZES.reduce((a, b) => a + b, 0)).toBe(100);
    expect(PANEL_IDS).toEqual(["sidebar", "terminal", "editor", "files"]);
  });

  it("only persists user layout changes while the full sidebar is visible", () => {
    expect(shouldPersistLayout(true, "full")).toBe(true);
    expect(shouldPersistLayout(false, "full")).toBe(false);
    expect(shouldPersistLayout(true, "rail")).toBe(false);
  });

  it("never persists layout changes while the files pane rail is active", () => {
    expect(shouldPersistLayout(true, "full", true)).toBe(false);
    expect(shouldPersistLayout(true, "full", false)).toBe(true);
  });

  it("restores a visible sidebar when expanding from a persisted collapsed layout", () => {
    expect(sizesToRestoredLayout([0, 54, 16, 30], ["sidebar"])).toEqual({
      sidebar: 14,
      terminal: 46.44,
      files: 13.76,
      editor: 25.8,
    });
  });

  it("leaves an already-visible saved sidebar layout untouched", () => {
    expect(sizesToRestoredLayout([12, 44, 16, 28], ["sidebar"])).toEqual({
      sidebar: 12,
      terminal: 44,
      files: 16,
      editor: 28,
    });
  });

  it("restores a visible files pane when expanding from a persisted zero", () => {
    const layout = sizesToRestoredLayout([14, 56, 0, 30], ["files"]);
    expect(layout.files).toBe(DEFAULT_SIZES[2]);
    expect(
      Object.values(layout).reduce((total, size) => total + size, 0),
    ).toBeCloseTo(100, 1);
  });

  it("restores both the sidebar and files pane from persisted zeros", () => {
    const layout = sizesToRestoredLayout([0, 70, 0, 30], ["sidebar", "files"]);
    expect(layout.sidebar).toBe(DEFAULT_SIZES[0]);
    expect(layout.files).toBe(DEFAULT_SIZES[2]);
    expect(
      Object.values(layout).reduce((total, size) => total + size, 0),
    ).toBeCloseTo(100, 1);
  });

  it("leaves visible panels untouched when nothing needs restoring", () => {
    expect(sizesToRestoredLayout([12, 44, 16, 28], ["sidebar", "files"])).toEqual(
      { sidebar: 12, terminal: 44, files: 16, editor: 28 },
    );
  });
});
