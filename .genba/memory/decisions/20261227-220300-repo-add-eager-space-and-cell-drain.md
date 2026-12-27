---
scope: repo
summary: Eagerly open Herdr space on spawn and drain cells on scale-down
why: Cells should expose their Herdr logs space immediately when scaled up and finish active jobs before exiting on scale-down
date: 2026-12-27
---

- Added `WorkspacePort.ensure(label, argv)` and `hc run --bg` implementation in `@repo/os-kit` (best-effort, skips live `logs` terminals)
- `createCellHomes.open` calls `workspaces.ensure` with `watch --full --clear --cell <cellId>` after resetting local logs
- Added `draining` cell state in `cellViewSchema` and optional `force?: boolean` in `scaleCellsContract` and `genba scale <cells> [--force]`
- `supervisor.scale` stops excess idle cells first, drains excess running cells (highest slot first), and cancels draining on scale-up
- `completeJobProcedure` triggers immediate `supervisor.reconcile()` when a draining cell finishes its job
- `stopAll()` and `scale --force` still kill immediately, refund active jobs, and remove spaces
- `genba queue --json` includes `desired`, and `genba-dashboard` uses `desired` for scale controls and shows `draining` dot color
