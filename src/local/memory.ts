export {
  boundProviderMemory,
  formatProjectMemory,
} from "../memory/provider-context";
export type {
  ProjectCheckpoint,
  ProjectMemoryContext,
  ProjectMemoryRecord,
} from "../memory/provider-context";

export type MemoryCheckpointInput = {
  workspaceRoot: string;
  summary: string;
  nextActions: string[];
  sessionId: string;
  idempotencyKey: string;
  updateState: false;
};

export type MemoryCheckpointClient = {
  checkpoint(input: MemoryCheckpointInput): Promise<unknown>;
};
