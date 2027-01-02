---
title: herdr Overall tab and per-machine control invariants
summary: Per-machine scale refreshes target machineId, stop/start split HTTP shutdown from gc server start, Open Cell uses space.select only, and tabs aggregate pool badges
sources:
  - apps/gemba-herdr/src/modules/gemba-dashboard/configuration/constraints.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/store.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/facade.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/actions/machine-actions.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/header.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/overall-view.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/tabs.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/main.ts
  - .genba/memory/decisions/20270102-124138-gemba-add-overall-tab.md
paths:
  - apps/gemba-herdr/src/modules/gemba-dashboard/**
verifiedAt: 1ec75a2
---

# herdr Overall tab and per-machine control invariants

- **Default tab & minimal header** (`configuration/constraints.ts`, `core/store.ts`, `presentation/header.ts`): `overall` is first in `TABS` and default `state.tab`. Header shows only brand, `online/total machines online`, busy/loading label, and `Refresh` (target picker, `+ New Order`, `Pull`, `Sync`, `Rebase`, `Clean`, `Cells -/+`, and `Start`/`Stop` removed).
- **Blank order flow removed**: `core/actions/new-order.ts`, `presentation/new-order-modal.ts`, and `newOrder*` state/facade fields are gone; `tunnel-events.ts` only defers refresh on `state.busy`.
- **Per-machine action routing** (`core/actions/machine-actions.ts`, `core/facade.ts`):
  - `scaleMachineCells` posts `{ count }` to `/api/v1/cells/scale` with explicit `machineId`, then refreshes that `machineId` via `connection.refreshMachine(machineId, ..., { forceSnapshot: true })` (not the active target's refresh, so scaling a non-active VPS updates the right card).
  - `stopMachine` posts `/api/v1/shutdown` with explicit `machineId`, disconnects that runtime, transitions it to `no_daemon`, clears `cells`, `desiredCells`, `version`, and `error`.
  - Both `scaleMachineCells` and `stopMachine` call `projectMachineToState` only when `machineId === machineIdOf(activeTarget().machine)`.
  - `startMachine` runs `gc server start` via `startServer` (optional `on` and `cwd`) and calls `connectMachine(session.target, notify)`.
- **Overall view & Herdr limit** (`presentation/overall-view.ts`): Renders `LOCAL` section before `VPS`. Shows `health.version` first token or `version unknown`. `[Open Cell]` uses `run('space.select', { id })` because `herdr-runtime.d.ts` has no split/lock pane command.
- **Pool tab badges** (`presentation/tabs.ts`): `Queue` and `History` badges compute from `facade.allOrders()`; `Incidents` counts `facade.allIncidents()`.
- **Related**: [multi-machine pool invariants](./20270102-123912-herdr-multi-machine-pool.md) and [decision](../../decisions/20270102-124138-gemba-add-overall-tab.md).
