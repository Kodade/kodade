export const KODAGENT_DOC_VERSION = 1;

export const personaDocName = "agents/personas.json";

export type AgentPersona = {
  id: string;
  name: string;
  prompt: string;
  providerId: string;
  skills: string[];
  connections: string[];
  createdAt: number;
  updatedAt: number;
};

export const MAX_PERSONAS = 200;
export const MAX_NAME_CHARS = 120;
export const MAX_PROMPT_CHARS = 20_000;
export const MAX_SKILL_REFS = 50;
export const MAX_CONNECTION_REFS = 50;

export const DEFAULT_PERSONA_NAME = "New persona";

export type PersistedPersonaDoc = {
  version: number;
  app: AgentPersona[];
  projects: Record<string, AgentPersona[]>;
};

export type PersonaInput = {
  name?: string;
  prompt?: string;
  providerId: string;
  skills?: string[];
  connections?: string[];
};

export function emptyPersonaDoc(): PersistedPersonaDoc {
  return { version: KODAGENT_DOC_VERSION, app: [], projects: {} };
}

export function isValidProviderId(providerId: unknown): providerId is string {
  return typeof providerId === "string" && providerId.trim().length > 0;
}

export function createPersona(
  id: string,
  now: number,
  input: PersonaInput,
): AgentPersona {
  if (!isValidProviderId(input.providerId)) {
    throw new Error("A persona requires a non-empty providerId.");
  }
  return {
    id,
    name: clampName(input.name ?? DEFAULT_PERSONA_NAME),
    prompt: clampPrompt(input.prompt ?? ""),
    providerId: input.providerId.trim(),
    skills: clampRefs(input.skills ?? [], MAX_SKILL_REFS),
    connections: clampRefs(input.connections ?? [], MAX_CONNECTION_REFS),
    createdAt: now,
    updatedAt: now,
  };
}

export type PersonaUpdate = Partial<PersonaInput>;

export function updatePersona(
  existing: AgentPersona,
  changes: PersonaUpdate,
  now: number,
): AgentPersona {
  if (changes.providerId !== undefined && !isValidProviderId(changes.providerId)) {
    throw new Error("A persona requires a non-empty providerId.");
  }
  return {
    ...existing,
    name: changes.name !== undefined ? clampName(changes.name) : existing.name,
    prompt: changes.prompt !== undefined ? clampPrompt(changes.prompt) : existing.prompt,
    providerId:
      changes.providerId !== undefined ? changes.providerId.trim() : existing.providerId,
    skills:
      changes.skills !== undefined
        ? clampRefs(changes.skills, MAX_SKILL_REFS)
        : existing.skills,
    connections:
      changes.connections !== undefined
        ? clampRefs(changes.connections, MAX_CONNECTION_REFS)
        : existing.connections,
    updatedAt: now,
  };
}

function clampName(name: string): string {
  const trimmed = name.trim() || DEFAULT_PERSONA_NAME;
  return trimmed.length > MAX_NAME_CHARS ? trimmed.slice(0, MAX_NAME_CHARS) : trimmed;
}

function clampPrompt(prompt: string): string {
  return prompt.length > MAX_PROMPT_CHARS ? prompt.slice(0, MAX_PROMPT_CHARS) : prompt;
}

function clampRefs(value: string[], max: number): string[] {
  const seen = new Set<string>();
  const refs: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const ref = entry.trim();
    if (!ref || seen.has(ref)) continue;
    seen.add(ref);
    refs.push(ref);
    if (refs.length >= max) break;
  }
  return refs;
}

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function parsePersistedPersonaDoc(raw: unknown): PersistedPersonaDoc | null {
  if (typeof raw !== "object" || raw === null) return null;
  const doc = raw as Record<string, unknown>;
  if (doc.version !== KODAGENT_DOC_VERSION) return null;
  return {
    version: KODAGENT_DOC_VERSION,
    app: parsePersonaList(doc.app),
    projects: parseProjects(doc.projects),
  };
}

function parseProjects(value: unknown): Record<string, AgentPersona[]> {
  if (typeof value !== "object" || value === null) return {};
  const out: Record<string, AgentPersona[]> = {};
  for (const [projectId, list] of Object.entries(value as Record<string, unknown>)) {
    if (!projectId || UNSAFE_KEYS.has(projectId)) continue;
    const personas = parsePersonaList(list);
    if (personas.length > 0) out[projectId] = personas;
  }
  return out;
}

function parsePersonaList(value: unknown): AgentPersona[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const personas: AgentPersona[] = [];
  for (const entry of value) {
    const persona = parsePersona(entry);
    if (!persona || seen.has(persona.id)) continue;
    seen.add(persona.id);
    personas.push(persona);
    if (personas.length >= MAX_PERSONAS) break;
  }
  return personas;
}

function parsePersona(value: unknown): AgentPersona | null {
  if (typeof value !== "object" || value === null) return null;
  const item = value as Record<string, unknown>;
  if (typeof item.id !== "string" || !item.id) return null;
  if (typeof item.providerId !== "string" || !item.providerId) return null;
  return {
    id: item.id,
    name: clampName(typeof item.name === "string" ? item.name : DEFAULT_PERSONA_NAME),
    prompt: clampPrompt(typeof item.prompt === "string" ? item.prompt : ""),
    providerId: item.providerId,
    skills: clampRefs(asStringArray(item.skills), MAX_SKILL_REFS),
    connections: clampRefs(asStringArray(item.connections), MAX_CONNECTION_REFS),
    createdAt: asTime(item.createdAt),
    updatedAt: asTime(item.updatedAt),
  };
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function asTime(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
