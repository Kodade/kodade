export type PrChecksSummary = {
  total: number;
  passed: number;
  failed: number;
  pending: number;
};

export type PrView = {
  title: string;
  state: string;
  url: string;
  checks: PrChecksSummary | null;
};

function bucketOf(token: string): "passed" | "failed" | "pending" {
  const t = token.toLowerCase();
  if (t.includes("success") || t === "pass" || t.includes("neutral") || t.includes("skip")) {
    return "passed";
  }
  if (
    t.includes("fail") ||
    t.includes("error") ||
    t.includes("cancel") ||
    t.includes("timed") ||
    t.includes("action_required")
  ) {
    return "failed";
  }
  return "pending";
}

function emptySummary(): PrChecksSummary {
  return { total: 0, passed: 0, failed: 0, pending: 0 };
}

function tally(summary: PrChecksSummary, token: string): void {
  summary.total++;
  summary[bucketOf(token)]++;
}

function rollupSummary(rollup: unknown): PrChecksSummary | null {
  if (!Array.isArray(rollup) || rollup.length === 0) return null;
  const summary = emptySummary();
  for (const entry of rollup) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    const token =
      (typeof e.conclusion === "string" && e.conclusion) ||
      (typeof e.state === "string" && e.state) ||
      (typeof e.status === "string" && e.status) ||
      "";
    if (token) tally(summary, token);
  }
  return summary.total > 0 ? summary : null;
}

export function parsePrView(raw: string): PrView | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const title = typeof v.title === "string" ? v.title : "";
  const state = typeof v.state === "string" ? v.state.toUpperCase() : "";
  const url = typeof v.url === "string" ? v.url : "";
  if (!title && !state && !url) return null;
  return { title, state, url, checks: rollupSummary(v.statusCheckRollup) };
}

const STATE_WORDS = /^(pass|fail|pending|skipping|successful|cancelled|error|neutral|queued)$/i;

export function parsePrChecks(raw: string): PrChecksSummary {
  const summary = emptySummary();
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const tokens = trimmed.split(/\t+/).map((t) => t.trim());
    const stateToken = tokens.slice(1).find((t) => STATE_WORDS.test(t));
    if (stateToken) tally(summary, stateToken);
  }
  return summary;
}
