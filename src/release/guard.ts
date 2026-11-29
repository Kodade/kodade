import {
  RELEASE_MANIFEST,
  developmentFeatureEnabled,
  type DevelopmentFeature,
  type ReleaseManifest,
} from "./manifest";

const FEATURE_NAMES: Record<DevelopmentFeature, string> = {
  local: "KödLocal",
  voice: "KödWhisper",
  ssh: "KödSSH",
  work: "KödWork",
  shell: "Ködade v2 shell",
  browser: "KödBrowser",
};

export function unavailableFeatureError(feature: DevelopmentFeature): Error {
  return new Error(
    `${FEATURE_NAMES[feature]} is unavailable in the public release`,
  );
}

export function guardDevelopmentIpc<T extends object>(
  feature: DevelopmentFeature,
  implementation: T,
  manifest: ReleaseManifest = RELEASE_MANIFEST,
): T {
  if (developmentFeatureEnabled(feature, manifest)) return implementation;
  return new Proxy(implementation, {
    get: () => () => Promise.reject(unavailableFeatureError(feature)),
  });
}
