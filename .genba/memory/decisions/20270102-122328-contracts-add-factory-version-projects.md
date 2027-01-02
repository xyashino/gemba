---
scope: contracts/factory
summary: Expose version and projects on Factory health and snapshot APIs
why: Dashboards need each machine's installed CLI version and repos over HTTP without remote CLI exec
date: 2027-01-02
sources:
  - packages/contracts/src/factory.contract.ts
  - packages/factory/src/application/procedures/factory/health.procedure.ts
  - packages/factory/src/application/procedures/factory/snapshot.procedure.ts
  - apps/gemba-core/src/cli/commands/endpoint.ts
tags: [factory, contracts, health, snapshot, endpoint]
---

- Added `version: z.string().min(1)` to `healthContract.out[200]` and `snapshotHealthSchema` while preserving `projectsCount`.
- Added `projects: z.array(projectSchema)` to `snapshotFullSchema` using `projectSchema` from `@repo/contracts/projects.contract`.
- Kept `snapshotUnchangedSchema` unchanged when `sinceSeq === seq`.
- Wired optional `version` through `FactoryRuntimeOptions`, `HostFactoryOptions`, and `EmbeddedFactoryOptions` with fallback `0.0.0-dev`.
- Passed `GENBA_VERSION` from `apps/gemba-core/src/bin.ts` into `startHostFactory` in daemon mode.
- Exposed `version` on `RunningEndpoint` JSON and text output in `apps/gemba-core/src/cli/commands/endpoint.ts`.
- Updated `parseSnapshot` in `apps/gemba-herdr` to read `raw.health.version` when top-level `raw.version` is absent.
