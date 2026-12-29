---
title: herdr dashboard awaiting column and delivered archive invariants
summary: Keep state.inbox loaded after Inbox tab removal; archive delivered orders in localStorage without changing order.status
paths:
  - packages/herdr-genba-mod/src/modules/genba-dashboard/configuration/constraints.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/core/facade.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/core/store.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/domain/board.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/integration/archived-storage.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/queue-view.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/history-view.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/tabs.ts
sources:
  - packages/herdr-genba-mod/src/modules/genba-dashboard/domain/board.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/core/facade.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/integration/archived-storage.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/queue-view.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/history-view.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/tabs.ts
  - packages/factory/src/application/procedures/orders/sync-prs.procedure.ts
  - .genba/memory/decisions/20261228-233524-runners-move-awaiting-archive-delivered.md
verifiedAt: a2b3c2d
---

# herdr dashboard awaiting column and delivered archive invariants

Related: [decision](../../decisions/20261228-233524-runners-move-awaiting-archive-delivered.md), [snapshot and events wait](./20261228-165921-herdr-dashboard-snapshot-events-wait.md).

- Keep `state.inbox` fetching intact even though the `Inbox` tab and `presentation/inbox-view.ts` were removed: both the Kanban `Awaiting` column (`awaitingInboxFiles`) and `new-order-modal.ts` (`state.inbox?.lines`) depend on it.
- Archive `delivered` orders strictly client-side without mutating `order.status`: `sync-prs.procedure.ts` only updates orders with `status === 'delivered'`.
- `integration/archived-storage.ts` keys `localStorage` by `genba.dashboard.archived:` + `JSON.stringify([machine ?? null, cwd ?? null])`, guards missing globals, `checking()`, and invalid JSON, and is reloaded on init and `facade.selectTarget`.
- `partitionOrdersForBoard(orders, archivedSlugs?)` only moves `delivered` orders in `archivedSlugs` to `history` (excluded from `activeCount`); non-`delivered` statuses ignore `archivedSlugs`.
- `selectInboxPath` and `toggleOrder` clear each other so only one detail panel renders below the Kanban board.
- Queue tab badge counts `activeCount + awaitingCount`; History filters archived delivered items under `'delivered'`.
