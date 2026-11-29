
import { createStore, type StoreApi } from "zustand/vanilla";
import type {
  AgentPersona,
  PersonaInput,
  PersonaUpdate,
} from "./persona";
import type { PersonaScope, PersonaStore } from "./persona-store";

export type AgentsDeps = {
  store: PersonaStore;
};

export function personaScopeKey(scope: PersonaScope): string {
  return scope.kind === "app" ? "app" : `project:${scope.projectId}`;
}

export type AgentsState = {
  personas: Record<string, AgentPersona[]>;
  loaded: boolean;
  storageReadable: boolean;
  mutationError: string | null;
  selectedRunTaskId: string | null;
  runOpenSeq: number;

  load(): Promise<void>;
  syncScope(scope: PersonaScope): void;
  personasFor(scope: PersonaScope): AgentPersona[];
  getPersona(scope: PersonaScope, id: string): AgentPersona | null;
  createPersona(scope: PersonaScope, input: PersonaInput): Promise<AgentPersona | null>;
  updatePersona(
    scope: PersonaScope,
    id: string,
    changes: PersonaUpdate,
  ): Promise<AgentPersona | null>;
  removePersona(scope: PersonaScope, id: string): Promise<void>;
  clearMutationError(): void;
  selectRun(taskId: string | null): void;
};

export function createAgentsStore(deps: AgentsDeps): StoreApi<AgentsState> {
  const { store } = deps;
  const known = new Map<string, PersonaScope>([["app", { kind: "app" }]]);

  return createStore<AgentsState>((set, get) => {
    const mirror = (scope: PersonaScope) => {
      const key = personaScopeKey(scope);
      known.set(key, scope);
      const list = store.list(scope);
      set((state) => ({ personas: { ...state.personas, [key]: list } }));
    };

    const message = (error: unknown) =>
      error instanceof Error ? error.message : String(error);

    return {
      personas: {},
      loaded: false,
      storageReadable: true,
      mutationError: null,
      selectedRunTaskId: null,
      runOpenSeq: 0,

      async load() {
        await store.load();
        for (const scope of known.values()) mirror(scope);
        set({ loaded: true, storageReadable: store.isReadable() });
      },

      syncScope(scope) {
        mirror(scope);
      },

      personasFor(scope) {
        return get().personas[personaScopeKey(scope)] ?? [];
      },

      getPersona(scope, id) {
        return store.get(scope, id);
      },

      async createPersona(scope, input) {
        try {
          const persona = await store.create(scope, input);
          mirror(scope);
          set({ mutationError: null });
          return persona;
        } catch (error) {
          set({ mutationError: message(error) });
          return null;
        }
      },

      async updatePersona(scope, id, changes) {
        try {
          const persona = await store.update(scope, id, changes);
          mirror(scope);
          set({ mutationError: null });
          return persona;
        } catch (error) {
          set({ mutationError: message(error) });
          return null;
        }
      },

      async removePersona(scope, id) {
        try {
          await store.remove(scope, id);
          mirror(scope);
          set({ mutationError: null });
        } catch (error) {
          set({ mutationError: message(error) });
        }
      },

      clearMutationError() {
        if (get().mutationError !== null) set({ mutationError: null });
      },

      selectRun(taskId) {
        set((state) => ({
          selectedRunTaskId: taskId,
          runOpenSeq: state.runOpenSeq + 1,
        }));
      },
    };
  });
}
