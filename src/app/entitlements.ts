export type Entitlements = {
  hasFeature(feature: string): boolean;
};

export function createEntitlements(overrides: Partial<Record<string, boolean>> = {}): Entitlements {
  return {
    hasFeature(feature: string): boolean {
      return overrides[feature] ?? true;
    },
  };
}

export const entitlements: Entitlements = createEntitlements();
