# ADR 0125: The KödSSH Pro gate reads the signed license

Status: accepted
Date: 2026-11-29

## Context

KödSSH checked `ssh.pro` through the injected `Entitlements` object in
`src/app/entitlements.ts`, whose default grants every feature. KödLocal
multi-backend, on the same screen, already read `licenseStore`. One component
had two gates, and the KödSSH one granted Pro to anyone, including a free user
with a remote target persisted in `kodade.json`.

## Decision

- Every `ssh.pro` check reads the signed-token selector: `RemoteHostsSection`,
  `RemoteFilesPane`, and `RemotePreviewPane` use
  `useStore(licenseStore, (license) => license.hasFeature(FEATURES.sshPro))`,
  and `appStore` uses `hasFeature` from `src/license` for `canUseRemote`, the
  chat runtime's `remoteTarget`, and `isRemoteProject`.
- The `entitlements` prop is gone from those components and from
  `WorkspaceFilesPane`, which only passed it through.
- Tests grant or withhold `ssh.pro` by replacing `hasFeature` on
  `licenseStore` and restore it after each test.

## Consequences

- Without a valid Pro license, KödSSH is limited to one remote terminal, and
  pinned remote projects, remote file browsing, and remote previews are locked,
  as ADR 0064 describes for every other paid feature.
- `src/app/entitlements.ts` still serves KödPR and KödHarness tools; they are
  out of this decision's scope.
