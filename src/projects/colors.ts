export const PROJECT_COLORS: {
  id: string;
  name: string;
  dark: string;
  light: string;
}[] = [
  { id: "red", name: "Red", dark: "#D96C75", light: "#C53645" },
  { id: "orange", name: "Orange", dark: "#D98A5B", light: "#B65B2B" },
  { id: "amber", name: "Amber", dark: "#CFA553", light: "#9B6D00" },
  { id: "green", name: "Green", dark: "#74A878", light: "#3C7A42" },
  { id: "teal", name: "Teal", dark: "#5FA99B", light: "#167A70" },
  { id: "blue", name: "Blue", dark: "#6299D4", light: "#336FB5" },
  { id: "copper", name: "Copper", dark: "#C9825C", light: "#A34F2C" },
  { id: "pink", name: "Pink", dark: "#D67CAA", light: "#B64D83" },
];

export function isProjectColorId(colorId: unknown): colorId is string {
  return (
    typeof colorId === "string" &&
    PROJECT_COLORS.some((color) => color.id === colorId)
  );
}

export function normalizeProjectColorId(colorId: unknown): string | undefined {
  if (colorId === "violet") return "copper";
  return isProjectColorId(colorId) ? colorId : undefined;
}

export function autoColorId(projectId: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < projectId.length; i += 1) {
    hash = Math.imul(hash ^ projectId.charCodeAt(i), 0x01000193);
  }
  return PROJECT_COLORS[(hash >>> 0) % PROJECT_COLORS.length].id;
}

export function projectColorHex(
  project: { id: string; color?: string },
  appearance: "dark" | "light",
): string {
  const colorId = isProjectColorId(project.color)
    ? project.color
    : autoColorId(project.id);
  return PROJECT_COLORS.find((color) => color.id === colorId)![appearance];
}
