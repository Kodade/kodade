import type { Vocabulary } from "./types";

export type HarvestInput = {
  files?: readonly string[];
  packageNames?: readonly string[];
  userTerms?: readonly string[];
  limit?: number;
};

const DEFAULT_LIMIT = 192;

const CODE_EXTENSIONS = new Set([
  "ts", "tsx", "js", "jsx", "mjs", "cjs",
  "rs", "py", "go", "rb", "java", "kt", "swift", "c", "h", "cpp", "cc",
  "json", "toml", "yaml", "yml", "md", "css", "scss", "sql", "sh",
]);

const NOISE_DIRS = new Set([
  "node_modules", "dist", "build", "target", "out", "coverage",
  ".git", ".github", "vendor", "__pycache__", ".next", ".cache",
]);

const SKIP_SEGMENTS = new Set(["src", "lib", "test", "tests", "app"]);

const STOP_STEMS = new Set([
  "index", "main", "mod", "types", "type", "utils", "util", "helpers",
  "helper", "config", "readme", "license", "package", "store", "model",
  "models", "app", "core", "common", "shared", "data", "test", "spec",
]);

function isInterestingStem(stem: string): boolean {
  if (stem.length < 2) return false;
  const hasUpperInside = /[a-z][A-Z]|[A-Z][a-z].*[A-Z]/.test(stem);
  const hasDigit = /\d/.test(stem);
  const hasSeparator = /[_-]/.test(stem);
  const isAcronym = /^[A-Z]{2,}$/.test(stem);
  return hasUpperInside || hasDigit || hasSeparator || isAcronym;
}

function splitExtension(basename: string): { stem: string; ext: string | null } {
  const dot = basename.lastIndexOf(".");
  if (dot <= 0) return { stem: basename, ext: null };
  return { stem: basename.slice(0, dot), ext: basename.slice(dot + 1).toLowerCase() };
}

function packageCandidates(name: string): string[] {
  const trimmed = name.trim();
  if (!trimmed) return [];
  const out = [trimmed];
  const scoped = /^@[^/]+\/(.+)$/.exec(trimmed);
  if (scoped) out.push(scoped[1]);
  return out;
}

function dedupe(terms: Iterable<string>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const term of terms) {
    const key = term.toLowerCase();
    if (!term || seen.has(key)) continue;
    seen.add(key);
    out.push(term);
  }
  return out;
}

export function harvestVocabulary(input: HarvestInput): Vocabulary {
  const limit = input.limit ?? DEFAULT_LIMIT;
  const harvested: string[] = [];

  for (const raw of input.files ?? []) {
    const path = raw.trim();
    if (!path) continue;
    const segments = path.split(/[/\\]/).filter(Boolean);
    if (segments.some((segment) => NOISE_DIRS.has(segment.toLowerCase()))) continue;
    segments.forEach((segment, index) => {
      if (SKIP_SEGMENTS.has(segment.toLowerCase())) return;
      const isLast = index === segments.length - 1;
      if (isLast) {
        const { stem, ext } = splitExtension(segment);
        if (ext && CODE_EXTENSIONS.has(ext)) harvested.push(segment);
        if (isInterestingStem(stem) && !STOP_STEMS.has(stem.toLowerCase())) {
          harvested.push(stem);
        }
      } else if (
        isInterestingStem(segment) &&
        !STOP_STEMS.has(segment.toLowerCase())
      ) {
        harvested.push(segment);
      }
    });
  }

  for (const name of input.packageNames ?? []) {
    for (const candidate of packageCandidates(name)) harvested.push(candidate);
  }

  const cappedHarvest = dedupe(harvested).slice(0, Math.max(0, limit));
  const userTerms = (input.userTerms ?? [])
    .map((term) => term.trim())
    .filter(Boolean);

  return { terms: dedupe([...userTerms, ...cappedHarvest]) };
}
