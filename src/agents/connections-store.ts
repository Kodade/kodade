import { createStore, type StoreApi } from "zustand/vanilla";
import type { AgentConnection, ConnectionInput, ConnectionUpdate } from "./connection";
import type { ConnectionScope, ConnectionStore } from "./connection-store";

export type ConnectionsDeps = {
  store: ConnectionStore;
};

export function connectionScopeKey(scope: ConnectionScope): string {
  return scope.kind === "app" ? "app" : `project:${scope.projectId}`;
}

export type ConnectionsState = {
  connections: Record<string, AgentConnection[]>;
  loaded: boolean;
  storageReadable: boolean;
  mutationError: string | null;

  load(): Promise<void>;
  syncScope(scope: ConnectionScope): void;
  connectionsFor(scope: ConnectionScope): AgentConnection[];
  getConnection(scope: ConnectionScope, id: string): AgentConnection | null;
  createConnection(
    scope: ConnectionScope,
    input: ConnectionInput,
  ): Promise<AgentConnection | null>;
  updateConnection(
    scope: ConnectionScope,
    id: string,
    changes: ConnectionUpdate,
  ): Promise<AgentConnection | null>;
  removeConnection(scope: ConnectionScope, id: string): Promise<void>;
  clearMutationError(): void;
};

export function createConnectionsStore(deps: ConnectionsDeps): StoreApi<ConnectionsState> {
  const { store } = deps;
  const known = new Map<string, ConnectionScope>([["app", { kind: "app" }]]);

  return createStore<ConnectionsState>((set, get) => {
    const mirror = (scope: ConnectionScope) => {
      const key = connectionScopeKey(scope);
      known.set(key, scope);
      const list = store.list(scope);
      set((state) => ({ connections: { ...state.connections, [key]: list } }));
    };

    const message = (error: unknown) =>
      error instanceof Error ? error.message : String(error);

    return {
      connections: {},
      loaded: false,
      storageReadable: true,
      mutationError: null,

      async load() {
        await store.load();
        for (const scope of known.values()) mirror(scope);
        set({ loaded: true, storageReadable: store.isReadable() });
      },

      syncScope(scope) {
        mirror(scope);
      },

      connectionsFor(scope) {
        return get().connections[connectionScopeKey(scope)] ?? [];
      },

      getConnection(scope, id) {
        return store.get(scope, id);
      },

      async createConnection(scope, input) {
        try {
          const connection = await store.create(scope, input);
          mirror(scope);
          set({ mutationError: null });
          return connection;
        } catch (error) {
          set({ mutationError: message(error) });
          return null;
        }
      },

      async updateConnection(scope, id, changes) {
        try {
          const connection = await store.update(scope, id, changes);
          mirror(scope);
          set({ mutationError: null });
          return connection;
        } catch (error) {
          set({ mutationError: message(error) });
          return null;
        }
      },

      async removeConnection(scope, id) {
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
    };
  });
}
