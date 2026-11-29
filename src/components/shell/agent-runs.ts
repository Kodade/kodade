import type { StoreApi } from "zustand/vanilla";
import type { ProjectsState } from "../../store/projects";
import type { KodworkState } from "../../kodwork/store";
import {
  isPendingChangeOwned,
  type HarnessState,
  type PendingChangeOwner,
} from "../../store/harness";
import type { AgentsState } from "../../agents/agents-store";
import type { AgentPersona } from "../../agents/persona";
import { personaDraftInput, personaTaskTitle } from "../../agents/persona-run";
import { planPersonaSkills } from "../../agents/persona-skills";

export function personaSkillsOwner(projectRoot: string): PendingChangeOwner {
  return { surface: "skills", scopeId: projectRoot };
}

export type LaunchPersonaRunResult = {
  taskId: string | null;
  skillsNotice: string | null;
};

export async function openAgentRun(
  workStore: StoreApi<KodworkState>,
  agentsStore: StoreApi<AgentsState>,
  projectId: string,
  taskId: string,
): Promise<void> {
  await workStore.getState().openTask(taskId, projectId);
  agentsStore.getState().selectRun(taskId);
}

export async function launchPersonaRun(
  projectsStore: StoreApi<ProjectsState>,
  workStore: StoreApi<KodworkState>,
  agentsStore: StoreApi<AgentsState>,
  projectId: string,
  persona: AgentPersona,
  skills?: {
    harness: StoreApi<HarnessState>;
    projectRoot: string | null;
    providerLabel?: string;
  },
  now: () => number = Date.now,
): Promise<LaunchPersonaRunResult> {
  if (projectsStore.getState().activeProjectId !== projectId) {
    await projectsStore.getState().setActiveProject(projectId);
  }
  const skillsNotice = skills ? await stagePersonaSkills(persona, skills) : null;
  const taskId = projectsStore.getState().addWorkSession(projectId);
  if (!taskId) return { taskId: null, skillsNotice };
  await workStore.getState().openTask(taskId, projectId);
  const draft = personaDraftInput(persona);
  workStore.getState().setProvider(taskId, draft.providerId);
  workStore.getState().setOutcome(taskId, draft.outcome);
  workStore.getState().setTitle(taskId, personaTaskTitle(persona.name, now()));
  agentsStore.getState().selectRun(taskId);
  return { taskId, skillsNotice };
}

async function stagePersonaSkills(
  persona: AgentPersona,
  deps: { harness: StoreApi<HarnessState>; projectRoot: string | null; providerLabel?: string },
): Promise<string | null> {
  if (persona.skills.length === 0) return null;
  const { harness, projectRoot } = deps;
  const label = deps.providerLabel ?? persona.providerId;
  if (!projectRoot) {
    return `This agent's skills weren't installed — open a workspace folder first. The run still launches.`;
  }
  const owner = personaSkillsOwner(projectRoot);
  try {
    await harness.getState().loadKodSkills(projectRoot);
    const plan = planPersonaSkills(persona, harness.getState().kodSkills ?? null, label);
    if (plan.skillIds.length === 0) return plan.notice;

    const staged = harness.getState().pendingChange ?? null;
    const stagedTitle = staged?.title ?? "";
    if (staged && !isPendingChangeOwned(staged, owner)) {
      return `This agent's KödSkills weren't installed — finish or cancel the pending “${stagedTitle}” change first. The run still launches.`;
    }
    if (staged) harness.getState().cancelPendingChange(owner);

    await harness
      .getState()
      .prepareKodSkills("install", plan.skillIds, plan.targetIds, projectRoot, owner);
    if (!isPendingChangeOwned(harness.getState().pendingChange ?? null, owner)) {
      const reason = harness.getState().mutationError;
      return `${plan.skillIds.join(", ")} couldn't be staged for install${reason ? `: ${reason}` : ""}. The run still launches.`;
    }
    return plan.notice ??
      `Review the staged KödSkills install for ${label} to finish setting this agent up. The run still launches.`;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return `Couldn't install this agent's KödSkills: ${reason}. The run still launches.`;
  }
}
