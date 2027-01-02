---
scope: gemba
summary: Consolidate daemon helpers, claim-label constants, and start calls
why: Remove duplicated CLI polling/count logic, local herdr label/lock definitions, dead wrappers, and legacy start aliases while preserving workspace boundaries.
sources:
  - apps/gemba-core/src/cli/daemon-helpers.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/domain/claim-labels.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/main.ts
---

- Extracted `STOP_TIMEOUT_MS`, `POLL_MS`, `MAX_CELLS`, `cellCountSchema`, `parseCellCount`, and `waitForProcessExit` into `apps/gemba-core/src/cli/daemon-helpers.ts`.
  - Reused across `daemon.ts`, `server.ts`, and `cells.ts` with unchanged error messages (`daemon <pid>` vs `gc server <pid>`).
- Added internal `apps/gemba-herdr/src/modules/gemba-dashboard/domain/claim-labels.ts` for `LOCK_REF_PREFIX`, `HOST_LABEL_PREFIX`, `PLAN_LABEL_PREFIX`, `QUEUED_LABEL`, `ACTIVE_STATUS_REMOVALS`, and `normalizeLockRef`.
  - Kept local to `gemba-herdr` because neither `apps/gemba-herdr` nor Layer 0 `packages/forge` depends on Layer 1 `@repo/line`.
  - Reused from `repository.ts`, `promote.ts`, and `plans.ts`.
- Standardized `gemba-dashboard/presentation/main.ts` banner buttons to invoke `['server', 'start']` instead of legacy `['start']`.
- Removed unused `runCellList`, `runCellScale`, `runProjectAdd`, `runProjectList`, and `runProjectRm` wrappers and their option types.
  - Migrated `host-commands.test.ts` to call `*.runRaw(deps, [...])` directly with the same black-box coverage.
