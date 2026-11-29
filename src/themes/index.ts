import type { Theme } from "./schema";
import { kodadeLight } from "./kodade-light";
import { kodadeDark } from "./kodade-dark";

export const THEMES: Theme[] = [kodadeLight, kodadeDark];

export const THEMES_BY_ID: Record<string, Theme> = Object.fromEntries(
  THEMES.map((t) => [t.id, t]),
);

export const SYSTEM_DARK_THEME = kodadeDark;
export const SYSTEM_LIGHT_THEME = kodadeLight;

export type { Theme } from "./schema";
export * from "./schema";
