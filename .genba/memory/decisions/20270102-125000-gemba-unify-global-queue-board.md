---
scope: gemba/herdr
summary: Unify global Queue Kanban with Awaiting machine picker
why: Pool-wide Queue needs one board, remote-URL project matching, target host labels, and partial-failure unlock recovery
date: 2027-01-02
sources:
  - apps/gemba-herdr/src/modules/gemba-dashboard/domain/board.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/domain/remote-url.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/actions/promote.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/queue-view.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/queue/machine-picker-modal.ts
tags: [herdr, queue, multi-machine]
---

- `allOrders` attaches `machineId`, `machineLabel`, and `projectName` across `MachineSession` entries for one global Queue board with machine and repo filter chips.
- `buildBoardColumns` accepts optional `knownHosts` so orders on connected pool machines render live without foreign-host lockouts.
- `order-card.ts` shows a `machine / repo` badge on non-external order cards.
- `domain/remote-url.ts` normalizes SSH/HTTPS/`.git` remotes to match target `projects[]` by URL (never local `cwd`) and computes picker eligibility (`offline`, `no_daemon`, `needs_login`, `repo not registered`, `repo not cloned locally`).
- `core/actions/promote.ts` acquires remote git lock and applies `genba:queued` + `genba:host:<target.host>` locally, then posts `/api/v1/orders/import` to the chosen machine's pool client endpoint.
- Failed imports after acquiring the lock retain `promotionError` with Retry and Unlock actions.
- `awaiting-column.ts` and `inbox-detail.ts` open the machine picker on `-> Queue` / `Import plan` and hide `Add all` when multiple machines are connected.
