import type { StorageIpc } from "../ipc/contract";
import {
  connectionDocName,
  createConnection,
  emptyConnectionDoc,
  isValidTransport,
  MAX_CONNECTIONS,
  parsePersistedConnectionDoc,
  updateConnection,
  type AgentConnection,
  type ConnectionInput,
  type ConnectionUpdate,
  type PersistedConnectionDoc,
} from "./connection";
import { connectionServerName, type InstalledProbe } from "./connection-install";

export type ConnectionScope = { kind: "app" } | { kind: "project"; projectId: string };

export type ConnectionStorage = Pick<StorageIpc, "readDoc" | "writeDoc">;

export type ConnectionStoreDeps = {
  storage: ConnectionStorage;
  newId?: () => string;
  now?: () => number;
};

export type ConnectionInstall = { cli: string; path: string };

export type ConnectionStore = {
  load(): Promise<void>;
  list(scope: ConnectionScope): AgentConnection[];
  get(scope: ConnectionScope, id: string): AgentConnection | null;
  isReadable(): boolean;
  create(scope: ConnectionScope, input: ConnectionInput): Promise<AgentConnection>;
  update(
    scope: ConnectionScope,
    id: string,
    changes: ConnectionUpdate,
  ): Promise<AgentConnection | null>;
  remove(scope: ConnectionScope, id: string): Promise<void>;
  installedState(
    connection: AgentConnection,
    probes: readonly InstalledProbe[],
  ): ConnectionInstall[];
};

export function createConnectionStore(deps: ConnectionStoreDeps): ConnectionStore {
  const newId = deps.newId ?? (() => crypto.randomUUID());
  const now = deps.now ?? (() => Date.now());

  let doc: PersistedConnectionDoc = emptyConnectionDoc();
  let readable = true;
  let loadPromise: Promise<void> | null = null;

  const runLoad = async (): Promise<void> => {
    let raw: string | null;
    try {
      raw = await deps.storage.readDoc(connectionDocName);
    } catch (error) {
      console.error("kodade: connection document read failed:", error);
      readable = false;
      loadPromise = null;
      return;
    }
    if (raw === null) return;
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      readable = false;
      return;
    }
    const parsed = parsePersistedConnectionDoc(value);
    if (!parsed) {
      readable = false;
      return;
    }
    doc = parsed;
  };

  const bucket = (scope: ConnectionScope): AgentConnection[] =>
    scope.kind === "app" ? doc.app : (doc.projects[scope.projectId] ?? []);

  const write = async (
    scope: ConnectionScope,
    connections: AgentConnection[],
  ): Promise<void> => {
    if (!readable) {
      throw new Error(
        "Connection document is unreadable; refusing to overwrite it. Resolve the on-disk document first.",
      );
    }
    if (scope.kind === "app") {
      doc = { ...doc, app: connections };
    } else {
      const projects = { ...doc.projects };
      if (connections.length > 0) projects[scope.projectId] = connections;
      else delete projects[scope.projectId];
      doc = { ...doc, projects };
    }
    await deps.storage.writeDoc(connectionDocName, JSON.stringify(doc));
  };

  return {
    load() {
      if (!loadPromise) loadPromise = runLoad();
      return loadPromise;
    },

    list(scope) {
      return bucket(scope).map((connection) => structuredClone(connection));
    },

    get(scope, id) {
      const connection = bucket(scope).find((entry) => entry.id === id);
      return connection ? structuredClone(connection) : null;
    },

    isReadable() {
      return readable;
    },

    async create(scope, input) {
      if (!isValidTransport(input.transport)) {
        throw new Error("A connection requires a stdio command or an http url.");
      }
      const current = bucket(scope);
      if (current.length >= MAX_CONNECTIONS) {
        throw new Error(`A scope cannot hold more than ${MAX_CONNECTIONS} connections.`);
      }
      const connection = createConnection(newId(), now(), input);
      await write(scope, [...current, connection]);
      return structuredClone(connection);
    },

    async update(scope, id, changes) {
      const connections = bucket(scope);
      const existing = connections.find((connection) => connection.id === id);
      if (!existing) return null;
      const next = updateConnection(existing, changes, now());
      await write(
        scope,
        connections.map((connection) => (connection.id === id ? next : connection)),
      );
      return structuredClone(next);
    },

    async remove(scope, id) {
      const connections = bucket(scope);
      if (!connections.some((connection) => connection.id === id)) return;
      await write(scope, connections.filter((connection) => connection.id !== id));
    },

    installedState(connection, probes) {
      const serverName = connectionServerName(connection);
      const installs: ConnectionInstall[] = [];
      const seen = new Set<string>();
      for (const probe of probes) {
        if (probe.server !== serverName) continue;
        const key = `${probe.cli}::${probe.path}`;
        if (seen.has(key)) continue;
        seen.add(key);
        installs.push({ cli: probe.cli, path: probe.path });
      }
      return installs;
    },
  };
}
