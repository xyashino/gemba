---
scope: genba
summary: Rename cell slot IDs from cell-<n> to cell_<n>
why: Use underscore cell slot IDs across generation, parsing, CLI errors, and tests while keeping once-<hex> unchanged
date: 2026-12-27
sources:
  - packages/line/src/cells.ts
  - apps/genba/src/cli/commands/watch-full.ts
  - packages/factory/src/application/services/cells/supervisor.ts
---

- Updated `CELL_ID` regex and `cellIdOf` in `packages/line/src/cells.ts` from `cell-<n>` to `cell_<n>`.
  - `slotOf('cell_1')` returns `1` and `cellIdOf(1)` returns `'cell_1'`.
  - `slotOf('cell-1')` returns `null` and `isCellId('cell-1')` returns `false`.
- Updated `--cell` error example in `apps/genba/src/cli/commands/watch-full.ts` to `cell_1`.
- Updated slot trim comment in `packages/factory/src/application/services/cells/supervisor.ts` to `cell_1 to cell_N`.
- Updated affected unit and e2e test fixtures across `apps/genba`, `packages/line`, `packages/runners`, `packages/os-kit`, `packages/cell`, and `packages/factory`.
- Confirmed `sanitizeName`, `sanitizeLabel`, and `PLAIN_ARG` preserve underscores unchanged.
- Left `once-<hex>` IDs, `.genba-local/cells/`, and historical memory entries untouched.
