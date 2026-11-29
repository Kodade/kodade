import { createStore } from "zustand/vanilla";
import type { ChatReviewTarget } from "../chat/model";
import type { FsChangedEvent, GitIpc, GithubIpc, Unlisten } from "../ipc/contract";
import { parseNumstat, parseUnifiedDiff } from "../review/parse";
import { type FileDiff, type ReviewComment, filePath } from "../review/model";
import { compileFixPrompt } from "../review/prompt";
import { type GithubItem, parseGithubList } from "../github/parse";
import { type PrChecksSummary, type PrView, parsePrChecks, parsePrView } from "./review-gh";

export type ReviewScope =
  | { kind: "worktree" }
  | { kind: "branch"; base: string | null }
  | { kind: "pr"; number: number; title?: string };

export type PrListItem = GithubItem;

export type ReviewCommentEntry = ReviewComment & { id: string };

export type TerminalWriter = { write(sessionId: string, data: string): Promise<void> | void };

const DEFAULT_BRANCH_CANDIDATES = ["origin/main", "main", "origin/master", "master"];

export type FileDiffStatus =
  | "idle"
  | "loading"
  | "loaded"
  | "error"
  | "binary"
  | "tooLarge";

export type ReviewFile = {
  path: string;
  oldPath: string | null;
  adds: number | null;
  dels: number | null;
  binary: boolean;
  renamed: boolean;
  expanded: boolean;
  diff: FileDiff | null;
  diffStatus: FileDiffStatus;
  diffError: string | null;
  diffBytes: number | null;
  untracked?: boolean;
};

export type ReviewTotals = { files: number; adds: number; dels: number };

export type ReviewState = {
  scope: ReviewScope;
  projectRoot: string | null;
  chatTarget: ChatReviewTarget | null;
  chatTargetChoices: ChatReviewTarget[];
  files: ReviewFile[];
  totals: ReviewTotals;
  loading: boolean;
  loaded: boolean;
  error: string | null;
  warnings: string[];

  branchBase: string | null;
  headBranch: string | null;

  reviewed: Record<string, true>;

  prList: PrListItem[];
  prListLoading: boolean;
  prView: PrView | null;
  prChecks: PrChecksSummary | null;

  comments: ReviewCommentEntry[];

  loadPrList(): Promise<void>;
  addComment(input: ReviewComment): string;
  updateComment(id: string, body: string): void;
  deleteComment(id: string): void;
  sendToSession(sessionId: string): Promise<void>;

  load(projectRoot: string): Promise<void>;
  refresh(): Promise<void>;
  openWorktree(projectRoot: string): Promise<void>;
  openChatReview(target: ChatReviewTarget): Promise<void>;
  selectChatTarget(target: ChatReviewTarget): Promise<void>;
  associateChatPullRequest(number: number): void;
  setScope(scope: ReviewScope): Promise<void>;
  toggleFile(path: string): Promise<void>;
  toggleReviewed(path: string): void;
  markAllRead(): void;
  watchFsChanges(): Promise<Unlisten>;
  reset(): void;
};

export type ReviewChecksDeps = {
  load(projectRoot: string, scopeKey: string): string[];
  save(projectRoot: string, scopeKey: string, paths: string[]): void;
};

export type ReviewDeps = {
  git: GitIpc;
  github?: GithubIpc;
  terminal?: TerminalWriter;
  watch: { onChanged(handler: (e: FsChangedEvent) => void): Promise<Unlisten> };
  maxDiffBytes?: number;
  debounceMs?: number;
  reviewChecks?: ReviewChecksDeps;
  onChatTargetSelected?(target: ChatReviewTarget): void;
};

const DEFAULT_MAX_DIFF_BYTES = 500 * 1024;
const DEFAULT_DEBOUNCE_MS = 200;

function reviewScopeKey(scope: ReviewScope, headBranch: string | null, branchBase: string | null): string {
  if (scope.kind === "worktree") return "worktree";
  if (scope.kind === "pr") return `pr:${scope.number}`;
  return `branch:${headBranch ?? "HEAD"}:${branchBase ?? scope.base ?? "auto"}`;
}

const PASTE_START = "\x1b[200~";
const PASTE_END = "\x1b[201~";
function framePaste(text: string): string {
  const safe = text.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
  return `${PASTE_START}${safe}${PASTE_END}`;
}

function prDiffArgs(n: number): string[] {
  return ["pr", "diff", String(n)];
}
function prViewArgs(n: number): string[] {
  return ["pr", "view", String(n), "--json", "number,title,author,state,url,statusCheckRollup"];
}
const CURRENT_PR_VIEW_ARGS = [
  "pr",
  "view",
  "--json",
  "number,title,author,state,url,statusCheckRollup",
];

function parsePullRequestNumber(raw: string): number | null {
  try {
    const value = JSON.parse(raw) as { number?: unknown };
    return typeof value.number === "number" && Number.isSafeInteger(value.number) && value.number > 0
      ? value.number
      : null;
  } catch {
    return null;
  }
}
function prChecksArgs(n: number): string[] {
  return ["pr", "checks", String(n)];
}
const PR_LIST_ARGS = ["pr", "list", "--state", "open", "--limit", "50", "--json", "number,title,author,labels,updatedAt"];

async function resolveBranchRange(
  git: GitIpc,
  projectRoot: string,
  explicitBase: string | null,
): Promise<
  { ok: true; range: string; baseName: string; headBranch: string } | { ok: false; error: string }
> {
  let baseName = explicitBase;
  if (baseName) {
    try {
      await git.run(projectRoot, ["rev-parse", "--verify", baseName]);
    } catch {
      return { ok: false, error: `base branch "${baseName}" not found` };
    }
  } else {
    for (const candidate of DEFAULT_BRANCH_CANDIDATES) {
      try {
        await git.run(projectRoot, ["rev-parse", "--verify", candidate]);
        baseName = candidate;
        break;
      } catch {
      }
    }
    if (!baseName) {
      return {
        ok: false,
        error: "couldn't detect a default branch (tried origin/main, main, origin/master, master)",
      };
    }
  }
  let mergeBase: { stdout: string };
  try {
    mergeBase = await git.run(projectRoot, ["merge-base", baseName, "HEAD"]);
  } catch {
    return { ok: false, error: `no common ancestor with "${baseName}"` };
  }
  const sha = mergeBase.stdout.trim();
  const head = await git.run(projectRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
  return { ok: true, range: `${sha}...HEAD`, baseName, headBranch: head.stdout.trim() };
}

function numstatArgs(scope: ReviewScope, range: string | null): string[] {
  if (scope.kind === "branch" && range) return ["diff", "--numstat", "-z", range];
  return ["diff", "--numstat", "-z", "HEAD"];
}

function fileDiffArgs(scope: ReviewScope, range: string | null, path: string): string[] {
  if (scope.kind === "branch" && range) return ["diff", "--no-color", range, "--", path];
  return ["diff", "--no-color", "HEAD", "--", path];
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function toReviewFile(entry: {
  oldPath: string | null;
  newPath: string;
  adds: number | null;
  dels: number | null;
  binary: boolean;
  renamed: boolean;
}): ReviewFile {
  return {
    path: entry.newPath,
    oldPath: entry.oldPath,
    adds: entry.adds,
    dels: entry.dels,
    binary: entry.binary,
    renamed: entry.renamed,
    expanded: false,
    diff: null,
    diffStatus: "idle",
    diffError: null,
    diffBytes: null,
  };
}

function toReviewFileFromDiff(diff: FileDiff): ReviewFile {
  const path = filePath(diff);
  return {
    path,
    oldPath: diff.status === "renamed" ? diff.oldPath : null,
    adds: diff.binary ? null : diff.adds,
    dels: diff.binary ? null : diff.dels,
    binary: diff.binary,
    renamed: diff.status === "renamed",
    expanded: false,
    diff: diff.binary ? null : diff,
    diffStatus: diff.binary ? "binary" : "loaded",
    diffError: null,
    diffBytes: null,
  };
}

function totalsOf(files: ReviewFile[]): ReviewTotals {
  let adds = 0;
  let dels = 0;
  for (const f of files) {
    adds += f.adds ?? 0;
    dels += f.dels ?? 0;
  }
  return { files: files.length, adds, dels };
}

function worktreeRoots(porcelain: string): string[] {
  return porcelain
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => line.slice("worktree ".length))
    .filter(Boolean);
}

function untrackedPaths(porcelain: string): string[] {
  return porcelain
    .split("\0")
    .filter((record) => record.startsWith("? "))
    .map((record) => record.slice(2))
    .filter((path) => path.length > 0);
}

function isSafeRelativePath(path: string): boolean {
  return !path.startsWith("/") && !path.startsWith("\\") && !path.startsWith(":") &&
    !path.split(/[\\/]/).includes("..");
}

export function createReviewStore(deps: ReviewDeps) {
  const maxDiffBytes = deps.maxDiffBytes ?? DEFAULT_MAX_DIFF_BYTES;
  const debounceMs = deps.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  let generation = 0;
  let targetGeneration = 0;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let currentRange: string | null = null;
  const commentStash = new Map<string, ReviewCommentEntry[]>();
  let commentSeq = 0;

  return createStore<ReviewState>((set, get) => {
    const commentKey = () => JSON.stringify([get().projectRoot, reviewScopeKey(get().scope, get().headBranch, get().branchBase)]);
    const loadComments = () => set({ comments: commentStash.get(commentKey()) ?? [] });

    const discoverPullRequest = async (
      target: ChatReviewTarget,
    ): Promise<ChatReviewTarget> => {
      if (target.pullRequest || !deps.github) return target;
      const root = target.selectedWorktreeRoot ?? target.executionRoot;
      try {
        const out = await deps.github.run(root, CURRENT_PR_VIEW_ARGS);
        const number = parsePullRequestNumber(out.stdout);
        return number ? { ...target, pullRequest: number } : target;
      } catch {
        return target;
      }
    };
    const setComments = (next: ReviewCommentEntry[]) => {
      commentStash.set(commentKey(), next);
      set({ comments: next });
    };

    const patchFile = (path: string, patch: Partial<ReviewFile>) => {
      set((s) => ({
        files: s.files.map((f) => (f.path === path ? { ...f, ...patch } : f)),
      }));
    };

    const persistReviewed = () => {
      const s = get();
      if (!s.projectRoot || !deps.reviewChecks) return;
      const key = reviewScopeKey(s.scope, s.headBranch, s.branchBase);
      deps.reviewChecks.save(s.projectRoot, key, Object.keys(s.reviewed));
    };

    const loadFileDiff = async (path: string) => {
      const gen = generation;
      const root = get().projectRoot;
      const scope = get().scope;
      if (!root) return;
      patchFile(path, { diffStatus: "loading", diffError: null });
      try {
        const out = await deps.git.run(root, fileDiffArgs(scope, currentRange, path));
        if (gen !== generation || get().projectRoot !== root) return;
        const current = get().files.find((f) => f.path === path);
        if (!current || !current.expanded) return;
        const bytes = byteLength(out.stdout);
        if (bytes > maxDiffBytes) {
          patchFile(path, { diffStatus: "tooLarge", diffBytes: bytes, diff: null });
          return;
        }
        const parsed = parseUnifiedDiff(out.stdout);
        const diff =
          parsed.items.find((f) => filePath(f) === path) ?? parsed.items[0] ?? null;
        if (!diff) {
          patchFile(path, { diffStatus: "loaded", diff: null, diffBytes: bytes });
          return;
        }
        if (diff.binary) {
          patchFile(path, { diffStatus: "binary", diff: null, diffBytes: bytes });
          return;
        }
        patchFile(path, { diffStatus: "loaded", diff, diffBytes: bytes });
      } catch (error) {
        if (gen !== generation || get().projectRoot !== root) return;
        patchFile(path, {
          diffStatus: "error",
          diffError: error instanceof Error ? error.message : String(error),
        });
      }
    };

    const loadPrHeader = async (root: string, n: number, gen: number) => {
      if (!deps.github) return;
      try {
        const viewOut = await deps.github.run(root, prViewArgs(n));
        if (gen !== generation) return;
        set({ prView: parsePrView(viewOut.stdout) });
      } catch {
      }
      try {
        const checksOut = await deps.github.run(root, prChecksArgs(n));
        if (gen !== generation) return;
        set({ prChecks: parsePrChecks(checksOut.stdout) });
      } catch {
        if (gen === generation) set((s) => ({ prChecks: s.prView?.checks ?? s.prChecks }));
      }
    };

    const loadPr = async (projectRoot: string, scope: Extract<ReviewScope, { kind: "pr" }>, gen: number) => {
      if (!deps.github) {
        set({ loading: false, error: "gh is required for PR review" });
        return;
      }
      currentRange = null;
      const diffOut = await deps.github.run(projectRoot, prDiffArgs(scope.number));
      if (gen !== generation) return;
      const parsed = parseUnifiedDiff(diffOut.stdout);
      const prev = new Map(get().files.map((f) => [f.path, f]));
      const files = parsed.items.map((d) => {
        const next = toReviewFileFromDiff(d);
        const old = prev.get(next.path);
        return old?.expanded ? { ...next, expanded: true } : next;
      });
      const key = reviewScopeKey(scope, null, null);
      const reviewedPaths = deps.reviewChecks?.load(projectRoot, key) ?? [];
      set({
        files,
        totals: totalsOf(files),
        warnings: parsed.warnings,
        loading: false,
        loaded: true,
        branchBase: null,
        headBranch: null,
        prView: null,
        prChecks: null,
        reviewed: Object.fromEntries(reviewedPaths.map((p) => [p, true])),
      });
      loadComments();
      void loadPrHeader(projectRoot, scope.number, gen);
    };

    return {
      scope: { kind: "worktree" },
      projectRoot: null,
      chatTarget: null,
      chatTargetChoices: [],
      files: [],
      totals: { files: 0, adds: 0, dels: 0 },
      loading: false,
      loaded: false,
      error: null,
      warnings: [],
      branchBase: null,
      headBranch: null,
      reviewed: {},
      prList: [],
      prListLoading: false,
      prView: null,
      prChecks: null,
      comments: [],

      async load(projectRoot) {
        ++targetGeneration;
        const gen = ++generation;
        const scope = get().scope;
        const sameProject = get().projectRoot === projectRoot;
        set({
          projectRoot,
          loading: true,
          error: null,
          ...(sameProject ? {} : { comments: [], branchBase: null, headBranch: null, files: [], totals: { files: 0, adds: 0, dels: 0 }, loaded: false }),
        });
        try {
          if (scope.kind === "pr") {
            await loadPr(projectRoot, scope, gen);
            return;
          }
          let branchBase: string | null = null;
          let headBranch: string | null = null;
          if (scope.kind === "branch") {
            const resolved = await resolveBranchRange(deps.git, projectRoot, scope.base);
            if (gen !== generation) return;
            if (!resolved.ok) {
              currentRange = null;
              set({ loading: false, error: resolved.error, branchBase: null, headBranch: null });
              return;
            }
            currentRange = resolved.range;
            branchBase = resolved.baseName;
            headBranch = resolved.headBranch;
          } else {
            currentRange = null;
          }
          const out = await deps.git.run(projectRoot, numstatArgs(scope, currentRange));
          if (gen !== generation) return;
          const parsed = parseNumstat(out.stdout);
          const extraWarnings: string[] = [];
          const untracked: ReviewFile[] = [];
          if (scope.kind === "worktree") {
            const status = await deps.git.run(projectRoot, ["status", "--porcelain=v2", "-z", "--untracked-files=all"]);
            if (gen !== generation || get().projectRoot !== projectRoot) return;
            for (const path of untrackedPaths(status.stdout)) {
              if (!isSafeRelativePath(path)) {
                extraWarnings.push(`ignored unsafe untracked path: ${JSON.stringify(path)}`);
                continue;
              }
              const diff = await deps.git.run(projectRoot, ["diff", "--no-index", "--no-color", "--", "/dev/null", path]);
              if (gen !== generation || get().projectRoot !== projectRoot) return;
              const parsedDiff = parseUnifiedDiff(diff.stdout).items[0];
              if (!parsedDiff) {
                extraWarnings.push(`could not read untracked file: ${JSON.stringify(path)}`);
                continue;
              }
              untracked.push({ ...toReviewFileFromDiff(parsedDiff), path, untracked: true });
            }
          }
          const prev = new Map(get().files.map((f) => [f.path, f]));
          const files = [...parsed.items.map((entry) => {
            const next = toReviewFile(entry);
            const old = prev.get(next.path);
            if (old?.expanded) {
              return { ...next, expanded: true, diffStatus: "idle" as FileDiffStatus };
            }
            return next;
          }), ...untracked];
          const key = reviewScopeKey(scope, headBranch, branchBase);
          const reviewedPaths = deps.reviewChecks?.load(projectRoot, key) ?? [];
          set({
            files,
            totals: totalsOf(files),
            warnings: [...parsed.warnings, ...extraWarnings],
            loading: false,
            loaded: true,
            branchBase,
            headBranch,
            prView: null,
            prChecks: null,
            reviewed: Object.fromEntries(reviewedPaths.map((p) => [p, true])),
          });
          loadComments();
          for (const f of files) {
            if (f.expanded) void loadFileDiff(f.path);
          }
        } catch (error) {
          if (gen !== generation) return;
          set({
            loading: false,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      },

      async refresh() {
        const root = get().projectRoot;
        if (!root) return;
        await get().load(root);
      },

      async openWorktree(projectRoot) {
        ++targetGeneration;
        set({
          comments: [],
          scope: { kind: "worktree" },
          branchBase: null,
          headBranch: null,
          error: null,
          chatTarget: null,
          chatTargetChoices: [],
        });
        await get().load(projectRoot);
      },

      async openChatReview(target) {
        ++generation;
        set({ comments: [], files: [], loaded: false });
        const targetGen = ++targetGeneration;
        let choices = [target];
        let selected = target;
        try {
          const out = await deps.git.run(target.executionRoot, ["worktree", "list", "--porcelain"]);
          if (targetGen !== targetGeneration) return;
          const roots = worktreeRoots(out.stdout).filter(
            (root) => root !== target.executionRoot && root !== target.selectedWorktreeRoot,
          );
          choices = [target, ...roots.map((root) => ({
            ...target,
            selectedWorktreeRoot: root,
            sharedCheckout: false,
          }))];

          if (!target.selectedWorktreeRoot && roots.length > 0) {
            const statuses = await Promise.all([
              deps.git.run(target.executionRoot, ["status", "--porcelain=v2", "-z", "--untracked-files=all"]),
              ...roots.map((root) =>
                deps.git.run(root, ["status", "--porcelain=v2", "-z", "--untracked-files=all"]),
              ),
            ]);
            if (targetGen !== targetGeneration) return;
            const dirtyRoots = roots.filter((_, index) => statuses[index + 1].stdout.length > 0);
            if (statuses[0].stdout.length === 0 && dirtyRoots.length === 1) {
              selected = {
                ...target,
                selectedWorktreeRoot: dirtyRoots[0],
                sharedCheckout: false,
              };
            }
          }
        } catch {
          if (targetGen !== targetGeneration) return;
        }
        selected = await discoverPullRequest(selected);
        if (targetGen !== targetGeneration) return;
        set({
          scope: { kind: "worktree" },
          projectRoot: selected.selectedWorktreeRoot ?? selected.executionRoot,
          comments: [],
          branchBase: null,
          headBranch: null,
          error: null,
          chatTarget: selected,
          chatTargetChoices: choices.length > 1 ? choices : [],
        });
        deps.onChatTargetSelected?.(selected);
        await get().load(selected.selectedWorktreeRoot ?? selected.executionRoot);
      },

      async selectChatTarget(target) {
        ++generation;
        set({ comments: [], files: [], loaded: false });
        const targetGen = ++targetGeneration;
        const selected = await discoverPullRequest(target);
        if (targetGen !== targetGeneration) return;
        set({ chatTarget: selected, chatTargetChoices: [], scope: { kind: "worktree" }, comments: [] });
        deps.onChatTargetSelected?.(selected);
        await get().load(selected.selectedWorktreeRoot ?? selected.executionRoot);
      },

      associateChatPullRequest(number) {
        ++targetGeneration;
        const target = get().chatTarget;
        if (!target || !Number.isSafeInteger(number) || number < 1) return;
        const next = { ...target, pullRequest: number };
        set({ chatTarget: next });
        deps.onChatTargetSelected?.(next);
      },

      async setScope(scope) {
        ++targetGeneration;
        if (scope.kind === "branch" && get().chatTarget?.baselineSha) {
          scope = { kind: "branch", base: get().chatTarget!.baselineSha };
        }
        set({ scope, branchBase: null, headBranch: null, comments: [], error: null });
        const root = get().projectRoot;
        if (root) await get().load(root);
      },

      async toggleFile(path) {
        const file = get().files.find((f) => f.path === path);
        if (!file) return;
        if (file.expanded) {
          patchFile(path, { expanded: false });
          return;
        }
        patchFile(path, { expanded: true });
        if (file.binary) {
          patchFile(path, { diffStatus: "binary" });
          return;
        }
        if (file.diffStatus === "idle" || file.diffStatus === "error") {
          await loadFileDiff(path);
        }
      },

      toggleReviewed(path) {
        set((s) => {
          const reviewed = { ...s.reviewed };
          if (reviewed[path]) delete reviewed[path];
          else reviewed[path] = true;
          return { reviewed };
        });
        persistReviewed();
      },

      markAllRead() {
        set((s) => ({ reviewed: Object.fromEntries(s.files.map((f) => [f.path, true as const])) }));
        persistReviewed();
      },

      async loadPrList() {
        const root = get().projectRoot;
        if (!root) return;
        if (!deps.github) {
          set({ error: "gh is required for PR review" });
          return;
        }
        set({ prListLoading: true });
        try {
          const out = await deps.github.run(root, PR_LIST_ARGS);
          if (get().projectRoot !== root) return;
          set({ prList: parseGithubList(out.stdout), prListLoading: false, error: null });
        } catch (error) {
          if (get().projectRoot !== root) return;
          set({
            prListLoading: false,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      },

      addComment(input) {
        const id = `c${++commentSeq}`;
        setComments([...get().comments, { ...input, id }]);
        return id;
      },

      updateComment(id, body) {
        setComments(get().comments.map((c) => (c.id === id ? { ...c, body } : c)));
      },

      deleteComment(id) {
        setComments(get().comments.filter((c) => c.id !== id));
      },

      async sendToSession(sessionId) {
        if (!deps.terminal) throw new Error("no terminal session to send to");
        const s = get();
        const files = s.files
          .map((f) => f.diff)
          .filter((d): d is FileDiff => d != null);
        const prompt = compileFixPrompt(s.comments, files);
        await deps.terminal.write(sessionId, framePaste(prompt));
      },

      watchFsChanges() {
        return deps.watch.onChanged(() => {
          if (!get().projectRoot) return;
          if (get().scope.kind === "pr") return;
          if (debounceTimer) clearTimeout(debounceTimer);
          debounceTimer = setTimeout(() => {
            debounceTimer = null;
            void get().refresh();
          }, debounceMs);
        });
      },

      reset() {
        generation++;
        targetGeneration++;
        currentRange = null;
        commentStash.clear();
        if (debounceTimer) {
          clearTimeout(debounceTimer);
          debounceTimer = null;
        }
        set({
          projectRoot: null,
          chatTarget: null,
          chatTargetChoices: [],
          files: [],
          totals: { files: 0, adds: 0, dels: 0 },
          loading: false,
          loaded: false,
          error: null,
          warnings: [],
          branchBase: null,
          headBranch: null,
          reviewed: {},
          prList: [],
          prListLoading: false,
          prView: null,
          prChecks: null,
          comments: [],
        });
      },
    };
  });
}
