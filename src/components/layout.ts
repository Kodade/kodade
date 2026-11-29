export const PANEL_IDS = ["sidebar", "terminal", "editor", "files"] as const;
export type PanelId = (typeof PANEL_IDS)[number];

const PERSISTED_PANEL_IDS = ["sidebar", "terminal", "files", "editor"] as const;

export const DEFAULT_SIZES: number[] = [14, 40, 16, 30];

export type Layout = Record<string, number>;

export function isPaneSizes(value: unknown): value is number[] {
  if (!Array.isArray(value) || value.length !== 4) return false;
  if (!value.every((n) => typeof n === "number" && isFinite(n) && n >= 0))
    return false;
  const sum = value.reduce((a, b) => a + b, 0);
  return sum >= 90 && sum <= 110;
}

export function shouldPersistLayout(
  isUserInteraction: boolean,
  sidebarMode: "full" | "rail",
  filesCollapsed = false,
): boolean {
  return isUserInteraction && sidebarMode === "full" && !filesCollapsed;
}

export function sizesToLayout(sizes: number[] | undefined): Layout {
  const src =
    sizes && sizes.length === PERSISTED_PANEL_IDS.length ? sizes : DEFAULT_SIZES;
  const layout: Layout = {};
  PANEL_IDS.forEach((id) => {
    const persistedIndex = PERSISTED_PANEL_IDS.indexOf(id);
    layout[id] = src[persistedIndex];
  });
  return layout;
}

export function sizesToRestoredLayout(
  sizes: number[] | undefined,
  expandIds: readonly PanelId[],
): Layout {
  const layout = sizesToLayout(sizes);
  const restore = expandIds.filter((id) => layout[id] <= 0);
  if (restore.length === 0) return layout;

  const restoredTotal = restore.reduce(
    (total, id) => total + DEFAULT_SIZES[PERSISTED_PANEL_IDS.indexOf(id)],
    0,
  );
  const remaining = PANEL_IDS.filter((id) => !restore.includes(id)).reduce(
    (total, id) => total + layout[id],
    0,
  );
  if (remaining <= 0) return sizesToLayout(undefined);

  const scale = (100 - restoredTotal) / remaining;
  const restored: Layout = {};
  PANEL_IDS.forEach((id) => {
    restored[id] = restore.includes(id)
      ? DEFAULT_SIZES[PERSISTED_PANEL_IDS.indexOf(id)]
      : roundLayoutSize(layout[id] * scale);
  });
  return restored;
}

function roundLayoutSize(value: number): number {
  return Math.round(value * 100) / 100;
}

export function layoutToSizes(layout: Layout): number[] {
  return PERSISTED_PANEL_IDS.map((id, i) =>
    typeof layout[id] === "number" ? layout[id] : DEFAULT_SIZES[i],
  );
}
