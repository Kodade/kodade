import type { Feature } from "./types";

export const FEATURES = {
  voxCleanup: "vox.cleanup",
  voxVocabulary: "vox.vocabulary",
  voxCommands: "vox.commands",
  voxStreaming: "vox.streaming",
  localAgent: "local.agent",
  localTools: "local.tools",
  localOrchestrate: "local.orchestrate",
  localMultiBox: "local.multibox",
  harnessPro: "harness.pro",
  kodprBranch: "kodpr.branch",
  kodprPr: "kodpr.pr",
  sshPro: "ssh.pro",
} as const satisfies Record<string, Feature>;

export type KnownFeature = (typeof FEATURES)[keyof typeof FEATURES];
