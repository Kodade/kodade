export type DiffLineKind = "context" | "add" | "del";

export type DiffLine = {
  kind: DiffLineKind;
  content: string;
  oldLine: number | null;
  newLine: number | null;
};

export type Hunk = {
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
};

export type FileStatus = "modified" | "added" | "deleted" | "renamed" | "binary";

export type FileDiff = {
  oldPath: string | null;
  newPath: string | null;
  status: FileStatus;
  adds: number;
  dels: number;
  binary: boolean;
  hunks: Hunk[];
};

export function filePath(file: FileDiff): string {
  return file.newPath ?? file.oldPath ?? "";
}

export type NumstatEntry = {
  oldPath: string | null;
  newPath: string;
  adds: number | null;
  dels: number | null;
  binary: boolean;
  renamed: boolean;
};

export type StatusEntryKind = "ordinary" | "renamed" | "untracked" | "ignored" | "unmerged";

export type StatusEntry = {
  kind: StatusEntryKind;
  path: string;
  origPath: string | null;
  indexStatus: string | null;
  worktreeStatus: string | null;
};

export type WorktreeEntry = {
  path: string;
  head: string | null;
  branch: string | null;
  bare: boolean;
  detached: boolean;
  locked: string | null;
  prunable: string | null;
};

export type ParseResult<T> = { items: T[]; warnings: string[] };

export type RiskBucket = "risky" | "routine" | "trivial";

export type RankedFile = {
  path: string;
  bucket: RiskBucket;
  score: number;
  adds: number;
  dels: number;
  reasons: string[];
};

export type ReviewComment = {
  path: string;
  startLine: number;
  endLine: number;
  body: string;
};
