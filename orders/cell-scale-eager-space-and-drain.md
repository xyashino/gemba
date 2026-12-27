---
title: Eagerly open Herdr space on cell scale-up and gracefully drain running cells on scale-down
line: feature
type: feat
priority: medium
---

## Objective

Create each cell's Herdr space as soon as the cell spawns on scale-up, and gracefully drain running cells on scale-down so active jobs finish before the cell exits and closes its space.

## Context

- `packages/factory/src/application/services/cells/cell-homes.ts` (`homes.open`) currently resets local log/timeline files and calls `dropWorkspace`, but does not open a Herdr space. `CellHomeDeps` already receives `selfCommand` and `workspaces`.
- `packages/os-kit/src/ports/workspace.port.ts` (`WorkspacePort`) currently exposes only `remove(label)`; `packages/os-kit/src/herdr-workspaces.ts` implements it via `hc`.
- Today, the Herdr space (`workspaceLabelOf(project, repoRoot, cellId)`) is created lazily in `packages/runners/src/herdr-core-app.ts` (`ensureLogsTerminal`) only when a cell claims a job and spawns the `logs` terminal (`logsCommandOf(selfCommand, cellId)` from `packages/line/src/cells.ts`).
- `packages/factory/src/application/services/cells/supervisor.ts` (`trim`) currently kills all cells with `slotOf(cellId) > desired` immediately, even running ones, requeuing their jobs with `refund: true`.
- `packages/factory/src/application/procedures/cells/claim-job.procedure.ts` already returns `assignment: null` when `ctx.supervisor.isStopping(cellId)` is true.
- `packages/contracts/src/factory.contract.ts` defines `cellViewSchema.state` as `z.enum(['idle', 'running'])` and `fleetShape` with `desired` and `cells`.
- `packages/herdr-genba-mod/mods/genba-dashboard/main.js` currently derives `cellCount` from `cells.length` (line 599) instead of `desired`, and renders cell pills with `idle`/`running` state and click-to-jump via `spaceForCell`.
- `apps/genba/src/__e2e__/e2e.test.ts` (line 564) has an existing test asserting that `genba scale 0` kills a running job and requeues it without spending an attempt.

## Verify first

- Check how `hc` spawns a detached/labeled terminal from CLI in `packages/os-kit/src/herdr-workspaces.ts` vs JSON-RPC in `packages/runners/src/herdr-core-app.ts` (`terminal.run` + `herdr.space`, `herdr.tab`, `genba`, `genba_workspace` labels + `space.rename`/`tab.rename`).
- Check where `genba scale` parses flags in `apps/genba/src/cli/commands-registry.ts` and `apps/genba/src/cli/commands/daemon.ts`.
- Check how `supervisor.reconcile()` is scheduled in `packages/factory/src/start.ts` and whether job completion triggers an immediate reconcile or waits for the next tick.

## Open decisions

- Emergency hard-stop during scale-down | Default: add optional `force?: boolean` to `scaleCellsContract` and `--force` flag to `genba scale <cells> [--force]`; default (`force: false`) drains running cells, while `--force` and `stopAll()` (`genba down`) kill immediately and refund/requeue active jobs.
- Which cells stop first when scaling down with a mix of idle and running cells | Default: stop idle cells above target first, then mark excess running cells (highest slot first) as draining; if idle cells below target exist while a higher slot is running, stop idle cells first to avoid interrupting running work while converging to `desired` active slots once draining finishes.
- Scaling back up while a cell is draining | Default: unmark draining cells (clear `stopping`) up to the new `desired` count so they resume claiming jobs without respawning.

## Out of scope

- Removing non-Genba terminals manually opened by the user inside a cell's Herdr space.
- Changing worktree ownership or order lifecycle rules.

## Done when

- [ ] Scaling up (e.g. `genba scale 2`) eagerly opens the Herdr space for each spawned cell with its `logs` terminal (`genba watch --full --clear --cell <cellId>`) before any job is claimed; failure when `hc` is unavailable is best-effort and does not block cell startup.
- [ ] Scaling down (without `--force`) immediately stops excess idle cells and removes their Herdr spaces, while marking excess running cells as `draining` (`state: 'draining'` in `cellViewSchema`).
- [ ] A draining cell refuses new job claims (`claim-job` returns `null`), finishes its in-flight job, and then exits cleanly with its Herdr space removed.
- [ ] Scaling back up cancels draining on running cells up to the new `desired` count.
- [ ] `genba scale <n> --force` and `genba down` (`stopAll`) still immediately terminate running cells, refund/requeue their active jobs, and remove their Herdr spaces.
- [ ] `genba-dashboard` uses `desired` for scale `+`/`-` target calculation, displays `draining` state on draining cell pills, and links immediately to newly scaled idle cell spaces.
- [ ] Existing and new unit/integration/e2e tests cover eager space open, graceful drain, scale-up cancel-drain, and `--force` hard-stop through public interfaces.
- [ ] `bun run test` passes
- [ ] `bun run lint` passes
- [ ] `bun run check-types` passes
- [ ] `bun run format:check` passes
