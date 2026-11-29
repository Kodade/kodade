import type { ArtifactKind, HarnessArtifact } from "./model";

export type MatrixRow = {
  identity: string;
  kind: ArtifactKind;
  path: string;
  paths: string[];
  representative: HarnessArtifact;
  cells: Partial<Record<string, HarnessArtifact>>;
};

export function projectMatrix(
  artifacts: readonly HarnessArtifact[],
  clis: readonly string[],
): MatrixRow[] {
  const allowed = new Set(clis);
  const order: string[] = [];
  const rows = new Map<string, MatrixRow>();

  for (const artifact of artifacts) {
    if (!allowed.has(artifact.cli)) continue;
    const key = rowIdentity(artifact);
    let row = rows.get(key);
    if (!row) {
      row = {
        identity: key,
        kind: artifact.kind,
        path: artifact.path,
        paths: [artifact.path],
        representative: artifact,
        cells: {},
      };
      rows.set(key, row);
      order.push(key);
    } else if (!row.paths.includes(artifact.path)) {
      row.paths.push(artifact.path);
    }
    row.cells[artifact.cli] = artifact;
  }

  return order.map((key) => rows.get(key)!);
}

function rowIdentity(artifact: HarnessArtifact): string {
  if (artifact.kind === "skill") {
    if (artifact.canonicalGroupId) {
      return `skill:managed:${artifact.canonicalGroupId}`;
    }
    if (
      artifact.status !== "orphaned-symlink" &&
      artifact.source.via === "symlink" &&
      artifact.source.target
    ) {
      return `skill:symlink:${artifact.source.target}`;
    }
  }
  return `${artifact.kind}:path:${artifact.path}`;
}
