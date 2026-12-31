---
scope: genba/factory
summary: Add host-wide global Cell pool and fair cross-project scheduling
why: One busy project must not starve other repos or exhaust host CPU/RAM/quota
date: 2026-12-31
sources:
  - packages/contracts/src/jobs.contract.ts
  - packages/factory/src/domain/schedule.ts
  - packages/factory/src/application/services/cells/supervisor.ts
  - packages/factory/src/application/services/cells/cell-homes.ts
  - packages/cell/src/runtime/loop.ts
tags: [factory, cell, scheduler, multi-project]
---

- Extended `JobAssignment` with `project: { id, name, adapter, rootPath, configJson }` so Cells resolve repo context per job.
- Added pure `selectNextDispatch` and `rankProjectCandidates` in `schedule.ts` enforcing host `maxCells`, per-project `maxCells`, priority, and least-recently-dispatched fairness.
- Moved host Cell homes and timelines under `$XDG_DATA_HOME/gc/cells/<cellId>/` and stopped passing `GENBA_REPO_ROOT` when spawning `gc __cell`.
- Updated Factory line loading to resolve per project (`<rootPath>/.genba/lines/` then `$XDG_CONFIG_HOME/gc/lines/` then fallback/built-in) without caching across jobs.
- Made `packages/cell` runtime derive `repoRoot` per job, isolate `WarmSessionHolder` by `projectId`, and report `env_error` cleanly on missing project paths.
