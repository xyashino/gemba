---
title: Global Cell pool, per-project caps, and fair scheduling
summary: Stateless host Cells resolve project context per job; schedule.ts enforces host and per-project maxCells with least-recently-dispatched fairness
paths:
  - packages/contracts/src/jobs.contract.ts
  - packages/factory/src/domain/schedule.ts
  - packages/factory/src/application/procedures/cells/claim-job.procedure.ts
  - packages/factory/src/application/core/lines.ts
  - packages/factory/src/application/services/cells/cell-homes.ts
  - packages/factory/src/application/services/cells/supervisor.ts
  - packages/cell/src/runtime/loop.ts
  - packages/cell/src/runtime/context.ts
  - packages/cell/src/runtime/station-operator.ts
  - packages/line/src/cells.ts
  - packages/line/src/state-dir.ts
sources:
  - packages/contracts/src/jobs.contract.ts
  - packages/factory/src/domain/schedule.ts
  - packages/factory/src/application/procedures/cells/claim-job.procedure.ts
  - packages/factory/src/application/core/lines.ts
  - packages/factory/src/application/services/cells/cell-homes.ts
  - packages/factory/src/application/services/cells/supervisor.ts
  - packages/cell/src/runtime/loop.ts
  - packages/cell/src/runtime/context.ts
  - packages/cell/src/runtime/station-operator.ts
  - packages/line/src/cells.ts
  - packages/line/src/state-dir.ts
  - .genba/memory/decisions/20261231-010000-genba-add-global-cell-pool-scheduler.md
verifiedAt: df9f4d6
---

# Global Cell pool, per-project caps, and fair scheduling

- `JobAssignment` includes `project` (`jobProjectSchema`: `id`, `name`, `adapter`, `rootPath`, `configJson`). `supervisor.ts` spawns `gc __cell` without `GENBA_REPO_ROOT` (`cwd` falls back to `dataDir`).
- `claim-job.procedure.ts` passes `hostMaxCells = desired > 0 ? desired : null` to pure `selectNextDispatch` / `rankProjectCandidates` in `schedule.ts`.
- `rankProjectCandidates` enforces host `maxCells` and per-project `maxCells` (`null` = unlimited up to host cap), then sorts by: `running` first, `PRIORITY_RANK` desc, `lastDispatchedAt` asc (`null` first), `activeJobs` asc, `createdAt` asc, `projectId` asc, `slug` asc.
- Line and role lookup order: `<projectRoot>/.genba/` -> `hostConfigDirOf()` (`$XDG_CONFIG_HOME/gc`, fallback `~/.config/gc`) -> `fallbackLine` (or `BUILTIN_ROLES` for roles). Factory reads lines per project without caching across jobs.
- When `dataDir` / `hostDataDir` is set, Cell homes, timelines, crash logs, and process logs use `hostCellsDirOf`, `hostCellDirOf`, `hostTimelinePathOf`, `hostCrashPathOf`, and `hostProcessLogPathOf` (`packages/line/src/cells.ts`).
- `WarmSession` tracks `projectId`; both `shouldTeardownBefore` (`loop.ts`) and `isWarmEligible` (`station-operator.ts`) isolate warm sessions by `projectId` and `orderId` so sessions never leak across projects even if `order.id` matches.
- Related: [cell scale-down draining](./20261227-220950-cell-scale-drain.md), [architecture](../../knowledge/architecture.md), [boundaries](../../knowledge/boundaries.md).
