type FontFamilyOption = { options: { fontFamily?: string } };

export function forceFontRemeasure(term: FontFamilyOption): void {
  const family = term.options.fontFamily;
  term.options.fontFamily = family === "monospace" ? "sans-serif" : "monospace";
  term.options.fontFamily = family;
}
