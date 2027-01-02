---
scope: gemba/factory
summary: Replace numeric cell slot ids with random hex ids
why: Avoid slot reuse so dropped or replaced cells start cleanly from scratch
date: 2027-01-02
sources:
  - packages/line/src/cells.ts
  - packages/factory/src/application/services/cells/cell-homes.ts
  - packages/factory/src/application/services/cells/supervisor.ts
  - apps/gemba-core/src/cli/commands/watch-full.ts
tags: [cells, supervisor, ids]
---

- Replace `cellIdOf`/`slotOf` with `newCellId` (`cell_<8-char hex>`) and `isManagedCellId` in `packages/line/src/cells.ts`
- Keep `onceIdOf` and `isOnceCellId`; `isCellId` now accepts random managed ids and `once-<hex>` while rejecting `cell_1` and `cell-1`
- Remove slot-reuse crash-log carryover and `crashed` tracking from `cell-homes.ts` and `supervisor.ts` so every new cell opens from scratch
- Order cells by `startedAt` with monotonic spawn sequence tie-breaker; trim excess cells newest-first and restore draining cells oldest-first
- Purge any orphaned managed cell directories not present in active `cells` map instead of comparing numeric slots
- Update `watch-full --cell` error hint to `cell_a1b2c3d4` and adjust affected tests
