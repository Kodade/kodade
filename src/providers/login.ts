import type { StoreApi } from "zustand/vanilla";
import type { ProjectsState } from "../store/projects";
import { AVAILABLE_PROVIDERS, loginCommandFor } from "./catalog";
import { buildRemoteProgramLaunch } from "../ssh/command";
import { remoteSessionBase, remoteTargetForProjectId } from "../ssh/model";

export function canOpenLoginTerminal(state: ProjectsState): boolean {
  return state.activeProjectId !== null;
}

export async function openLoginTerminal(
  store: StoreApi<ProjectsState>,
  providerId: string,
): Promise<void> {
  const provider = AVAILABLE_PROVIDERS.find(
    (candidate) => candidate.id === providerId,
  );
  if (!provider) throw new Error(`unknown provider: ${providerId}`);
  const state = store.getState();
  const target = state.activeProjectId
    ? remoteTargetForProjectId(state.remoteTargets, state.activeProjectId)
    : null;
  const command = loginCommandFor(provider, target !== null);
  await state.launchInSession(
    target ? buildRemoteProgramLaunch(command) : command,
    target ? remoteSessionBase(provider.id) : provider.id,
  );
}
