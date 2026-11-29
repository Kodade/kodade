import type { StorageIpc } from "../ipc/contract";
import {
  createPersona,
  emptyPersonaDoc,
  isValidProviderId,
  MAX_PERSONAS,
  parsePersistedPersonaDoc,
  personaDocName,
  updatePersona,
  type AgentPersona,
  type PersistedPersonaDoc,
  type PersonaInput,
  type PersonaUpdate,
} from "./persona";

export type PersonaScope = { kind: "app" } | { kind: "project"; projectId: string };

export type PersonaStorage = Pick<StorageIpc, "readDoc" | "writeDoc">;

export type PersonaStoreDeps = {
  storage: PersonaStorage;
  newId?: () => string;
  now?: () => number;
};

export type PersonaStore = {
  load(): Promise<void>;
  list(scope: PersonaScope): AgentPersona[];
  get(scope: PersonaScope, id: string): AgentPersona | null;
  isReadable(): boolean;
  create(scope: PersonaScope, input: PersonaInput): Promise<AgentPersona>;
  update(
    scope: PersonaScope,
    id: string,
    changes: PersonaUpdate,
  ): Promise<AgentPersona | null>;
  remove(scope: PersonaScope, id: string): Promise<void>;
};

export function createPersonaStore(deps: PersonaStoreDeps): PersonaStore {
  const newId = deps.newId ?? (() => crypto.randomUUID());
  const now = deps.now ?? (() => Date.now());

  let doc: PersistedPersonaDoc = emptyPersonaDoc();
  let readable = true;
  let loadPromise: Promise<void> | null = null;

  const runLoad = async (): Promise<void> => {
    let raw: string | null;
    try {
      raw = await deps.storage.readDoc(personaDocName);
    } catch (error) {
      console.error("kodade: persona document read failed:", error);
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
    const parsed = parsePersistedPersonaDoc(value);
    if (!parsed) {
      readable = false;
      return;
    }
    doc = parsed;
  };

  const bucket = (scope: PersonaScope): AgentPersona[] =>
    scope.kind === "app" ? doc.app : (doc.projects[scope.projectId] ?? []);

  const write = async (scope: PersonaScope, personas: AgentPersona[]): Promise<void> => {
    if (!readable) {
      throw new Error(
        "Persona document is unreadable; refusing to overwrite it. Resolve the on-disk document first.",
      );
    }
    if (scope.kind === "app") {
      doc = { ...doc, app: personas };
    } else {
      const projects = { ...doc.projects };
      if (personas.length > 0) projects[scope.projectId] = personas;
      else delete projects[scope.projectId];
      doc = { ...doc, projects };
    }
    await deps.storage.writeDoc(personaDocName, JSON.stringify(doc));
  };

  return {
    load() {
      if (!loadPromise) loadPromise = runLoad();
      return loadPromise;
    },

    list(scope) {
      return bucket(scope).map((persona) => structuredClone(persona));
    },

    get(scope, id) {
      const persona = bucket(scope).find((entry) => entry.id === id);
      return persona ? structuredClone(persona) : null;
    },

    isReadable() {
      return readable;
    },

    async create(scope, input) {
      if (!isValidProviderId(input.providerId)) {
        throw new Error("A persona requires a non-empty providerId.");
      }
      const current = bucket(scope);
      if (current.length >= MAX_PERSONAS) {
        throw new Error(`A scope cannot hold more than ${MAX_PERSONAS} personas.`);
      }
      const persona = createPersona(newId(), now(), input);
      await write(scope, [...current, persona]);
      return structuredClone(persona);
    },

    async update(scope, id, changes) {
      const personas = bucket(scope);
      const existing = personas.find((persona) => persona.id === id);
      if (!existing) return null;
      const next = updatePersona(existing, changes, now());
      await write(
        scope,
        personas.map((persona) => (persona.id === id ? next : persona)),
      );
      return structuredClone(next);
    },

    async remove(scope, id) {
      const personas = bucket(scope);
      if (!personas.some((persona) => persona.id === id)) return;
      await write(scope, personas.filter((persona) => persona.id !== id));
    },
  };
}
