export const KODCONNECTION_DOC_VERSION = 1;

export const connectionDocName = "agents/connections.json";

export type ConnectionSource = "catalog" | "custom";

export type ConnectionTransport =
  | { kind: "stdio"; command: string; args: string[] }
  | { kind: "http"; url: string };

export type AgentConnection = {
  id: string;
  name: string;
  source: ConnectionSource;
  catalogId?: string;
  transport: ConnectionTransport;
  authNote: string;
  createdAt: number;
  updatedAt: number;
};

export const MAX_CONNECTIONS = 200;
export const MAX_NAME_CHARS = 120;
export const MAX_AUTH_NOTE_CHARS = 1_000;
export const MAX_CATALOG_ID_CHARS = 120;
export const MAX_COMMAND_CHARS = 500;
export const MAX_ARGS = 50;
export const MAX_ARG_CHARS = 500;
export const MAX_URL_CHARS = 2_000;

export const DEFAULT_CONNECTION_NAME = "New connection";

export type PersistedConnectionDoc = {
  version: number;
  app: AgentConnection[];
  projects: Record<string, AgentConnection[]>;
};

export type ConnectionInput = {
  name?: string;
  source: ConnectionSource;
  catalogId?: string;
  transport: ConnectionTransport;
  authNote?: string;
};

export function emptyConnectionDoc(): PersistedConnectionDoc {
  return { version: KODCONNECTION_DOC_VERSION, app: [], projects: {} };
}

export function isValidTransport(value: unknown): value is ConnectionTransport {
  return normalizeTransport(value) !== null;
}

export function createConnection(
  id: string,
  now: number,
  input: ConnectionInput,
): AgentConnection {
  const transport = normalizeTransport(input.transport);
  if (!transport) {
    throw new Error("A connection requires a stdio command or an http url.");
  }
  const connection: AgentConnection = {
    id,
    name: clampName(input.name ?? DEFAULT_CONNECTION_NAME),
    source: input.source === "custom" ? "custom" : "catalog",
    transport,
    authNote: clampAuthNote(input.authNote ?? ""),
    createdAt: now,
    updatedAt: now,
  };
  if (connection.source === "catalog" && input.catalogId) {
    connection.catalogId = clampCatalogId(input.catalogId);
  }
  return connection;
}

export type ConnectionUpdate = {
  name?: string;
  transport?: ConnectionTransport;
  authNote?: string;
};

export function updateConnection(
  existing: AgentConnection,
  changes: ConnectionUpdate,
  now: number,
): AgentConnection {
  let transport = existing.transport;
  if (changes.transport !== undefined) {
    const next = normalizeTransport(changes.transport);
    if (!next) {
      throw new Error("A connection requires a stdio command or an http url.");
    }
    transport = next;
  }
  return {
    ...existing,
    name: changes.name !== undefined ? clampName(changes.name) : existing.name,
    transport,
    authNote:
      changes.authNote !== undefined ? clampAuthNote(changes.authNote) : existing.authNote,
    updatedAt: now,
  };
}

function clampName(name: string): string {
  const trimmed = name.trim() || DEFAULT_CONNECTION_NAME;
  return trimmed.length > MAX_NAME_CHARS ? trimmed.slice(0, MAX_NAME_CHARS) : trimmed;
}

function clampAuthNote(note: string): string {
  return note.length > MAX_AUTH_NOTE_CHARS ? note.slice(0, MAX_AUTH_NOTE_CHARS) : note;
}

function clampCatalogId(id: string): string {
  const trimmed = id.trim();
  return trimmed.length > MAX_CATALOG_ID_CHARS ? trimmed.slice(0, MAX_CATALOG_ID_CHARS) : trimmed;
}

function clampText(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}

function normalizeTransport(value: unknown): ConnectionTransport | null {
  if (typeof value !== "object" || value === null) return null;
  const t = value as Record<string, unknown>;
  if (t.kind === "stdio") {
    if (typeof t.command !== "string") return null;
    const command = clampText(t.command.trim(), MAX_COMMAND_CHARS);
    if (!command) return null;
    return { kind: "stdio", command, args: clampArgs(t.args) };
  }
  if (t.kind === "http") {
    if (typeof t.url !== "string") return null;
    const url = clampText(t.url.trim(), MAX_URL_CHARS);
    if (!url) return null;
    return { kind: "http", url };
  }
  return null;
}

function clampArgs(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const args: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const arg = clampText(entry, MAX_ARG_CHARS);
    args.push(arg);
    if (args.length >= MAX_ARGS) break;
  }
  return args;
}

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function parsePersistedConnectionDoc(raw: unknown): PersistedConnectionDoc | null {
  if (typeof raw !== "object" || raw === null) return null;
  const doc = raw as Record<string, unknown>;
  if (doc.version !== KODCONNECTION_DOC_VERSION) return null;
  return {
    version: KODCONNECTION_DOC_VERSION,
    app: parseConnectionList(doc.app),
    projects: parseProjects(doc.projects),
  };
}

function parseProjects(value: unknown): Record<string, AgentConnection[]> {
  if (typeof value !== "object" || value === null) return {};
  const out: Record<string, AgentConnection[]> = {};
  for (const [projectId, list] of Object.entries(value as Record<string, unknown>)) {
    if (!projectId || UNSAFE_KEYS.has(projectId)) continue;
    const connections = parseConnectionList(list);
    if (connections.length > 0) out[projectId] = connections;
  }
  return out;
}

function parseConnectionList(value: unknown): AgentConnection[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const connections: AgentConnection[] = [];
  for (const entry of value) {
    const connection = parseConnection(entry);
    if (!connection || seen.has(connection.id)) continue;
    seen.add(connection.id);
    connections.push(connection);
    if (connections.length >= MAX_CONNECTIONS) break;
  }
  return connections;
}

function parseConnection(value: unknown): AgentConnection | null {
  if (typeof value !== "object" || value === null) return null;
  const item = value as Record<string, unknown>;
  if (typeof item.id !== "string" || !item.id) return null;
  const transport = normalizeTransport(item.transport);
  if (!transport) return null;
  const source: ConnectionSource = item.source === "custom" ? "custom" : "catalog";
  const connection: AgentConnection = {
    id: item.id,
    name: clampName(typeof item.name === "string" ? item.name : DEFAULT_CONNECTION_NAME),
    source,
    transport,
    authNote: clampAuthNote(typeof item.authNote === "string" ? item.authNote : ""),
    createdAt: asTime(item.createdAt),
    updatedAt: asTime(item.updatedAt),
  };
  if (source === "catalog" && typeof item.catalogId === "string" && item.catalogId) {
    connection.catalogId = clampCatalogId(item.catalogId);
  }
  return connection;
}

function asTime(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
