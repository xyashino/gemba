---
title: Factory health and snapshot expose version and projects
summary: health and snapshot include non-empty version (fallback 0.0.0-dev); full snapshot adds projects[]; gc endpoint exposes version
paths:
  - packages/contracts/src/factory.contract.ts
  - packages/factory/src/config.ts
  - packages/factory/src/application/core/context.ts
  - packages/factory/src/application/procedures/factory/health.procedure.ts
  - packages/factory/src/application/procedures/factory/snapshot.procedure.ts
  - packages/factory/src/bootstrap/transport.ts
  - packages/factory/src/start.ts
  - packages/factory/src/embedded.ts
  - apps/gemba-core/src/bin.ts
  - apps/gemba-core/src/cli/commands/endpoint.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/integration/mappers.ts
sources:
  - packages/contracts/src/factory.contract.ts
  - packages/factory/src/config.ts
  - packages/factory/src/bootstrap/transport.ts
  - packages/factory/src/application/procedures/factory/health.procedure.ts
  - packages/factory/src/application/procedures/factory/snapshot.procedure.ts
  - apps/gemba-core/src/bin.ts
  - apps/gemba-core/src/cli/commands/endpoint.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/integration/mappers.ts
  - .genba/memory/decisions/20270102-122328-contracts-add-factory-version-projects.md
verifiedAt: b5cf8e6
---

# Factory health and snapshot expose version and projects

- `healthContract.out[200]` and `snapshotHealthSchema` require `version: z.string().min(1)` while keeping `projectsCount`.
- `snapshotFullSchema` adds `projects: z.array(projectSchema)` (reused from `packages/contracts/src/projects.contract.ts`). `snapshotProcedure` calls `ctx.store.listProjects()` once for both `projects` and `health.projectsCount`. `snapshotUnchangedSchema` stays `{ code: 200, unchanged: true, seq, factoryId? }`.
- `createFactoryCore` trims optional `version` and falls back to `DEFAULT_FACTORY_VERSION` (`'0.0.0-dev'`) when omitted or blank, so embedded and test factories always satisfy the schema.
- `apps/gemba-core/src/bin.ts` passes trimmed `GENBA_VERSION` into `startHostFactory` in daemon mode; `RunningEndpoint` in `apps/gemba-core/src/cli/commands/endpoint.ts` exposes `version` in JSON and `version=<v>` in text output.
- `parseSnapshot` in `apps/gemba-herdr/src/modules/gemba-dashboard/integration/mappers.ts` checks top-level `raw.version` first, then falls back to `raw.health.version`.
- Related: [snapshot API, typed event contracts, and factory-client](./20261229-171350-snapshot-api-and-factory-client.md) and [decision](../../decisions/20270102-122328-contracts-add-factory-version-projects.md).
