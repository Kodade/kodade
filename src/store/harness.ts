
import { createStore } from "zustand/vanilla";
import { FEATURES, hasFeature as hasLicenseFeature } from "../license";
import type { ConfigIpc, FileRead, ProjectSkillSourceBundle } from "../ipc/contract";
import type {
  ChangeReceipt,
  ConfigChange,
  HarnessAdapter,
  HarnessChangeRequest,
  VerifyResult,
} from "../harness/contract";
import type {
  HarnessArtifact,
  HarnessInventory,
  HarnessScope,
  ScanContext,
} from "../harness/model";
import type { McpKeyPath, McpServerSpec } from "../harness/merge";
import { scanInventory } from "../harness/scan";
import {
  buildKodSkillsRequests,
  inspectKodSkills,
  type KodSkillsAction,
  type KodSkillsModel,
} from "../harness/kodskills";
import {
  buildProjectSkillRequests,
  inspectProjectSkill,
  type ProjectSkillAction,
  type ProjectSkillModel,
} from "../harness/project-skills";

export type HarnessDeps = {
  config: ConfigIpc;
  adapters: readonly HarnessAdapter[];
  now?: () => number;
  hasFeature?: typeof hasLicenseFeature;
};

export type McpTarget = {
  cli: string;
  path: string;
  format: "json" | "jsonc" | "toml";
  keyPath: McpKeyPath;
};

export type PendingChangeOwner = {
  surface: "harness" | "memory" | "connections" | "skills";
  scopeId: string;
};

export type PendingChange = {
  cli: string;
  title: string;
  change: ConfigChange;
  artifact?: HarnessArtifact;
  owner: PendingChangeOwner;
  items?: PendingChangeItem[];
  validate?: () => Promise<VerifyResult>;
};

export type PendingChangeItem = {
  cli: string;
  title: string;
  change: ConfigChange;
  artifact?: HarnessArtifact;
};

export function isPendingChangeOwned(
  pending: PendingChange | null,
  owner: PendingChangeOwner,
): pending is PendingChange {
  return pending?.owner.surface === owner.surface && pending.owner.scopeId === owner.scopeId;
}

export type PlannedBatchRequest = {
  cli: string;
  title: string;
  request: HarnessChangeRequest;
};

async function stageBatch(
  setState: (state: Partial<HarnessState>) => void,
  adapterFor: (cli: string) => HarnessAdapter | undefined,
  planned: readonly PlannedBatchRequest[],
  title: string,
  owner: PendingChangeOwner,
  validate?: () => Promise<VerifyResult>,
) {
  setState({ preparing: true, mutationError: null });
  try {
    const items: PendingChangeItem[] = [];
    for (const plan of planned) {
      const adapter = adapterFor(plan.cli);
      if (!adapter) throw new Error(`no adapter for ${plan.cli}`);
      items.push({
        cli: plan.cli,
        title: plan.title,
        change: await adapter.plan(plan.request),
      });
    }
    const first = items[0];
    if (!first) {
      setState({ pendingChange: null, preparing: false });
      return;
    }
    setState({
      pendingChange: {
        cli: first.cli,
        title,
        change: first.change,
        owner,
        items,
        validate,
      },
      preparing: false,
    });
  } catch (error) {
    setState({
      preparing: false,
      mutationError: error instanceof Error ? error.message : String(error),
    });
  }
}

export type HarnessState = {
  inventory: HarnessInventory | null;
  scanning: boolean;
  scanError: string | null;
  lastScannedAt: number | null;

  pendingChange: PendingChange | null;
  preparing: boolean;
  applying: boolean;
  mutationError: string | null;
  kodSkills: KodSkillsModel | null;
  kodSkillsLoading: boolean;
  kodSkillsError: string | null;
  projectSkill: ProjectSkillModel | null;
  projectSkillLoading: boolean;
  projectSkillError: string | null;

  prepareToggle(artifactId: string, projectRoot: string, owner?: PendingChangeOwner): Promise<void>;
  prepareEdit(
    artifactId: string,
    newText: string,
    projectRoot: string,
    owner?: PendingChangeOwner,
  ): Promise<void>;
  listMcpTargets(scope: HarnessScope, projectRoot: string): Promise<McpTarget[]>;
  prepareAddMcpServer(
    target: McpTarget,
    spec: McpServerSpec,
    projectRoot: string,
    owner?: PendingChangeOwner,
  ): Promise<void>;
  prepareBatch(
    planned: readonly PlannedBatchRequest[],
    title: string,
    owner: PendingChangeOwner,
    validate?: () => Promise<VerifyResult>,
  ): Promise<void>;
  confirmPendingChange(owner?: PendingChangeOwner): Promise<void>;
  cancelPendingChange(owner?: PendingChangeOwner): void;
  loadKodSkills(projectRoot: string): Promise<void>;
  prepareKodSkills(
    action: KodSkillsAction,
    skillIds: readonly string[],
    targetIds: readonly string[],
    projectRoot: string,
    owner?: PendingChangeOwner,
  ): Promise<void>;
  loadProjectSkill(
    bundle: ProjectSkillSourceBundle,
    projectRoot: string,
    ownerIds?: readonly string[],
  ): Promise<void>;
  prepareProjectSkill(
    action: ProjectSkillAction,
    targetIds: readonly string[],
    projectRoot: string,
    owner?: PendingChangeOwner,
  ): Promise<void>;
  prepareProjectSkillReconcile(
    projectRoot: string,
    owner?: PendingChangeOwner,
  ): Promise<void>;
  clearProjectSkill(): void;

  rescan(scope: HarnessScope, ctx: ScanContext): Promise<void>;
  rescanScope(scope: HarnessScope, projectRoot: string): Promise<void>;
  readArtifact(path: string, projectRoot: string): Promise<FileRead>;
};

export function createHarnessStore(deps: HarnessDeps) {
  let generation = 0;
  const now = deps.now ?? Date.now;
  const featureEnabled = deps.hasFeature ?? hasLicenseFeature;
  const hasHarnessPro = () => featureEnabled(FEATURES.harnessPro);
  let projectSkillOwnerIds: readonly string[] | undefined;
  let lastScan: { scope: HarnessScope; projectRoot: string } | null = null;

  const adapterFor = (cli: string): HarnessAdapter | undefined =>
    deps.adapters.find((adapter) => adapter.cli === cli);
  const defaultOwner = (projectRoot: string): PendingChangeOwner => ({
    surface: "harness",
    scopeId: projectRoot,
  });

  return createStore<HarnessState>((set, get) => ({
    inventory: null,
    scanning: false,
    scanError: null,
    lastScannedAt: null,
    pendingChange: null,
    preparing: false,
    applying: false,
    mutationError: null,
    kodSkills: null,
    kodSkillsLoading: false,
    kodSkillsError: null,
    projectSkill: null,
    projectSkillLoading: false,
    projectSkillError: null,

    async rescan(scope, ctx) {
      const gen = ++generation;
      set({ scanning: true, scanError: null });
      try {
        const inventory = await scanInventory(deps.adapters, scope, ctx, now);
        if (gen !== generation) return;
        set({ inventory, scanning: false, lastScannedAt: inventory.scannedAt });
      } catch (error) {
        if (gen !== generation) return;
        set({
          scanning: false,
          scanError: error instanceof Error ? error.message : String(error),
        });
      }
    },

    async rescanScope(scope, projectRoot) {
      lastScan = { scope, projectRoot };
      set({ scanning: true, scanError: null });
      try {
        const ctx = await buildScanContext(deps.config, projectRoot);
        await get().rescan(scope, ctx);
      } catch (error) {
        set({
          scanning: false,
          scanError: error instanceof Error ? error.message : String(error),
        });
      }
    },

    readArtifact(path, projectRoot) {
      return deps.config.read(path, projectRoot);
    },

    async prepareToggle(artifactId, projectRoot, owner = defaultOwner(projectRoot)) {
      const artifact = get().inventory?.artifacts.find((a) => a.id === artifactId);
      if (!artifact) {
        set({ mutationError: "that artifact is no longer in the harness" });
        return;
      }
      const adapter = adapterFor(artifact.cli);
      if (!adapter) {
        set({ mutationError: `no adapter for ${artifact.cli}` });
        return;
      }
      const action = artifact.enabled ? "disable" : "enable";
      set({ preparing: true, mutationError: null });
      try {
        const change = await adapter.plan({ artifactId, action, projectRoot, artifact });
        set({
          pendingChange: { cli: artifact.cli, title: `${action} ${artifact.name}`, change, artifact, owner },
          preparing: false,
        });
      } catch (error) {
        set({
          preparing: false,
          mutationError: error instanceof Error ? error.message : String(error),
        });
      }
    },

    async prepareEdit(artifactId, newText, projectRoot, owner = defaultOwner(projectRoot)) {
      const artifact = get().inventory?.artifacts.find((a) => a.id === artifactId);
      if (!artifact) {
        set({ mutationError: "that artifact is no longer in the harness" });
        return;
      }
      if (artifact.kind !== "instruction") {
        set({ mutationError: "only instruction files can be edited here" });
        return;
      }
      const adapter = adapterFor(artifact.cli);
      if (!adapter) {
        set({ mutationError: `no adapter for ${artifact.cli}` });
        return;
      }
      set({ preparing: true, mutationError: null });
      try {
        const change = await adapter.plan({
          artifactId,
          action: "edit",
          projectRoot,
          artifact,
          payload: { path: artifact.path, newText },
        });
        set({
          pendingChange: { cli: artifact.cli, title: `edit ${artifact.name}`, change, artifact, owner },
          preparing: false,
        });
      } catch (error) {
        set({
          preparing: false,
          mutationError: error instanceof Error ? error.message : String(error),
        });
      }
    },

    async listMcpTargets(scope, projectRoot) {
      const ctx = await buildScanContext(deps.config, projectRoot);
      const targets: McpTarget[] = [];
      for (const adapter of deps.adapters) {
        const locations = await adapter.detect(scope, ctx);
        for (const loc of locations) {
          if (
            loc.kind === "mcp-server" &&
            loc.mcpKeyPath &&
            (loc.format === "json" || loc.format === "jsonc" || loc.format === "toml")
          ) {
            targets.push({
              cli: adapter.cli,
              path: loc.path,
              format: loc.format,
              keyPath: loc.mcpKeyPath,
            });
          }
        }
      }
      return targets;
    },

    async prepareAddMcpServer(target, spec, projectRoot, owner = defaultOwner(projectRoot)) {
      const adapter = adapterFor(target.cli);
      if (!adapter) {
        set({ mutationError: `no adapter for ${target.cli}` });
        return;
      }
      set({ preparing: true, mutationError: null });
      try {
        const change = await adapter.plan({
          artifactId: `${target.cli}:add-mcp:${spec.name}`,
          action: "add-mcp-server",
          projectRoot,
          payload: {
            path: target.path,
            format: target.format,
            keyPath: target.keyPath,
            server: spec,
          },
        });
        set({
          pendingChange: { cli: target.cli, title: `add MCP server ${spec.name}`, change, owner },
          preparing: false,
        });
      } catch (error) {
        set({
          preparing: false,
          mutationError: error instanceof Error ? error.message : String(error),
        });
      }
    },

    prepareBatch(planned, title, owner, validate) {
      return stageBatch(set, adapterFor, planned, title, owner, validate);
    },

    async loadKodSkills(projectRoot) {
      set({ kodSkillsLoading: true, kodSkillsError: null });
      try {
        const ctx = await buildScanContext(deps.config, projectRoot);
        const model = await inspectKodSkills(deps.config, ctx, hasHarnessPro());
        set({ kodSkills: model, kodSkillsLoading: false });
      } catch (error) {
        set({
          kodSkills: null,
          kodSkillsLoading: false,
          kodSkillsError: error instanceof Error ? error.message : String(error),
        });
      }
    },

    async prepareKodSkills(
      action,
      skillIds,
      targetIds,
      projectRoot,
      owner = defaultOwner(projectRoot),
    ) {
      const model = get().kodSkills;
      if (!model) {
        set({ mutationError: "load KödSkills before preparing a change" });
        return;
      }
      const planned = buildKodSkillsRequests(
        model,
        action,
        skillIds,
        targetIds,
        projectRoot,
        hasHarnessPro(),
      );
      if (planned.length === 0) {
        set({ mutationError: `no selected KödSkills are eligible to ${action}` });
        return;
      }
      await stageBatch(
        set,
        adapterFor,
        planned,
        `${action} ${planned.length} KödSkills ${planned.length === 1 ? "change" : "changes"}`,
        owner,
      );
    },

    async loadProjectSkill(bundle, projectRoot, ownerIds) {
      projectSkillOwnerIds = ownerIds;
      set({
        projectSkill: null,
        projectSkillLoading: true,
        projectSkillError: null,
        mutationError: null,
      });
      try {
        const ctx = await buildScanContext(deps.config, projectRoot);
        const model = await inspectProjectSkill(
          deps.config,
          bundle,
          ctx,
          hasHarnessPro(),
          projectSkillOwnerIds,
        );
        set({ projectSkill: model, projectSkillLoading: false });
      } catch (error) {
        set({
          projectSkill: null,
          projectSkillLoading: false,
          projectSkillError: error instanceof Error ? error.message : String(error),
        });
      }
    },

    clearProjectSkill() {
      projectSkillOwnerIds = undefined;
      set({
        projectSkill: null,
        projectSkillLoading: false,
        projectSkillError: null,
      });
    },

    async prepareProjectSkill(
      action,
      targetIds,
      projectRoot,
      owner = defaultOwner(projectRoot),
    ) {
      const model = get().projectSkill;
      if (!model) {
        set({ mutationError: "choose a project skill folder before preparing a change" });
        return;
      }
      const planned = buildProjectSkillRequests(
        model,
        action,
        targetIds,
        projectRoot,
        hasHarnessPro(),
        projectSkillOwnerIds,
      );
      if (planned.length === 0) {
        set({ mutationError: `no selected project skill targets are eligible to ${action}` });
        return;
      }
      await stageBatch(
        set,
        adapterFor,
        planned,
        `${action} ${model.skill.id} in ${planned.length} ${
          planned.length === 1 ? "target" : "targets"
        }`,
        owner,
      );
    },

    async prepareProjectSkillReconcile(
      projectRoot,
      owner = defaultOwner(projectRoot),
    ) {
      const model = get().projectSkill;
      if (!model) {
        set({ mutationError: "load a project skill before preparing a change" });
        return;
      }
      const installIds = model.cells
        .filter((cell) => cell.status === "ready")
        .map((cell) => cell.targetId);
      const updateIds = model.cells
        .filter((cell) => cell.status === "update")
        .map((cell) => cell.targetId);
      const planned = [
        ...buildProjectSkillRequests(
          model,
          "install",
          installIds,
          projectRoot,
          hasHarnessPro(),
          projectSkillOwnerIds,
        ),
        ...buildProjectSkillRequests(
          model,
          "update",
          updateIds,
          projectRoot,
          hasHarnessPro(),
          projectSkillOwnerIds,
        ),
      ];
      if (planned.length === 0) return;
      await stageBatch(
        set,
        adapterFor,
        planned,
        `install or update ${model.skill.id} in ${planned.length} ${
          planned.length === 1 ? "target" : "targets"
        }`,
        owner,
      );
    },

    async confirmPendingChange(owner) {
      const pending = get().pendingChange;
      if (!pending || (owner && !isPendingChangeOwned(pending, owner))) return;
      const items = pending.items ?? [
        { cli: pending.cli, title: pending.title, change: pending.change, artifact: pending.artifact },
      ];
      const adapters = items.map((item) => adapterFor(item.cli));
      const missing = items.find((_, index) => !adapters[index]);
      if (missing) {
        set({ mutationError: `no adapter for ${missing.cli}` });
        return;
      }
      set({ applying: true, mutationError: null });
      const rescan = async () => {
        if (lastScan) await get().rescanScope(lastScan.scope, lastScan.projectRoot);
      };
      const applied: { adapter: HarnessAdapter; receipt: ChangeReceipt }[] = [];
      const rollback = async (entries: typeof applied): Promise<string[]> => {
        const errors: string[] = [];
        for (const entry of [...entries].reverse()) {
          try {
            await entry.adapter.restore(entry.receipt);
          } catch (error) {
            errors.push(error instanceof Error ? error.message : String(error));
          }
        }
        return errors;
      };
      try {
        for (let index = 0; index < items.length; index++) {
          const item = items[index];
          const adapter = adapters[index]!;
          const receipt = await adapter.apply(item.change);
          applied.push({ adapter, receipt });
          const result = await adapter.verify(receipt);
          if (!result.ok) {
            const restoreErrors = await rollback(applied);
            let message = `${items.length > 1 ? "batch" : "change"} reverted: ${result.reason}`;
            if (restoreErrors.length > 0) {
              message = `verify failed: ${result.reason}; restore also failed: ${restoreErrors.join("; ")}`;
            }
            set({ applying: false, pendingChange: null, mutationError: message });
            await rescan();
            return;
          }
        }
        if (pending.validate) {
          const result = await pending.validate();
          if (!result.ok) {
            const restoreErrors = await rollback(applied);
            const message = restoreErrors.length > 0
              ? `health verification failed: ${result.reason}; restore also failed: ${restoreErrors.join("; ")}`
              : `batch reverted: ${result.reason}`;
            set({ applying: false, pendingChange: null, mutationError: message });
            await rescan();
            return;
          }
        }
        set({ applying: false, pendingChange: null });
        await rescan();
      } catch (error) {
        const restoreErrors = await rollback(applied);
        const detail = error instanceof Error ? error.message : String(error);
        set({
          applying: false,
          pendingChange: null,
          mutationError: restoreErrors.length > 0
            ? `${detail}; restore also failed: ${restoreErrors.join("; ")}`
            : detail,
        });
        await rescan();
      }
    },

    cancelPendingChange(owner) {
      const pending = get().pendingChange;
      if (pending && owner && !isPendingChangeOwned(pending, owner)) return;
      set({ pendingChange: null, mutationError: null });
    },
  }));
}

export async function buildScanContext(
  config: ConfigIpc,
  projectRoot: string,
): Promise<ScanContext> {
  const env = await config.env();
  return {
    home: env.home,
    platform: env.platform,
    projectRoot,
    appDataRoaming: env.appDataRoaming,
    appDataLocal: env.appDataLocal,
  };
}
