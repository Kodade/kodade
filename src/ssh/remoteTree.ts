export type RemoteEntryType = "dir" | "file";

export type RemoteTreeNode = {
  name: string;
  path: string;
  type: RemoteEntryType;
  children?: RemoteTreeNode[];
};

export type RemoteListing = {
  root: string;
  nodes: RemoteTreeNode[];
  truncated: boolean;
};

const LINE_RE = /^([DFL]):(.+)$/s;

export function parseRemoteFind(root: string, stdout: string, entryCap: number): RemoteListing {
  const rawLines = stdout.split("\n").map((line) => line.replace(/\r$/, "").replaceAll("\0", "\n")).filter((line) => line.length > 0);
  const truncated = rawLines.length > entryCap;
  const lines = rawLines.slice(0, entryCap);

  const byPath = new Map<string, RemoteTreeNode>();
  const order: string[] = [];
  const normalizedRoot = stripTrailingSlash(root);

  for (const line of lines) {
    const match = LINE_RE.exec(line);
    if (!match) continue;
    const [, marker, rawPath] = match;
    let path = stripTrailingSlash(rawPath);
    if (path === ".") continue;
    if (path.startsWith("./")) {
      path = normalizedRoot === "/" ? `/${path.slice(2)}` : `${normalizedRoot}/${path.slice(2)}`;
    }
    if (path === "" || path === normalizedRoot) continue;
    if (!isUnderRemoteRoot(path, normalizedRoot)) continue;
    if (byPath.has(path)) continue;
    const type: RemoteEntryType = marker === "D" ? "dir" : "file";
    byPath.set(path, {
      name: remoteBasename(path),
      path,
      type,
      children: type === "dir" ? [] : undefined,
    });
    order.push(path);
  }

  const topLevel: RemoteTreeNode[] = [];
  for (const path of order) {
    const node = byPath.get(path)!;
    const parentPath = remoteDirname(path);
    const parent = parentPath !== normalizedRoot ? byPath.get(parentPath) : undefined;
    if (parent && parent.type === "dir") {
      parent.children!.push(node);
    } else {
      topLevel.push(node);
    }
  }

  sortTree(topLevel);
  return { root: normalizedRoot, nodes: topLevel, truncated };
}

function sortTree(nodes: RemoteTreeNode[]): void {
  nodes.sort((a, b) => {
    if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  for (const node of nodes) {
    if (node.children) sortTree(node.children);
  }
}

function stripTrailingSlash(path: string): string {
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}

function isUnderRemoteRoot(path: string, root: string): boolean {
  const prefix = root === "/" ? "/" : `${root}/`;
  return path.startsWith(prefix);
}

export function remoteBasename(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx === -1 ? path : path.slice(idx + 1);
}

function remoteDirname(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx <= 0 ? "/" : path.slice(0, idx);
}
