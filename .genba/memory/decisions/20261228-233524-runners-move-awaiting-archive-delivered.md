---
scope: runners/herdr-dashboard
summary: Move awaiting orders to Kanban, show queued state, archive delivered
why: Keep unimported files, queued waits, and delivered archiving on one board without mutating order status
date: 2026-12-28
sources:
  - packages/herdr-genba-mod/src/modules/genba-dashboard/domain/board.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/integration/archived-storage.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/queue-view.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/history-view.ts
tags: [herdr, dashboard, kanban, archive]
---

- Removed separate Inbox tab and `presentation/inbox-view.ts`; kept `state.inbox` loading intact for new-order modal and awaiting column.
- Added `Awaiting` column before `Queued` showing `file.state !== 'known'` sorted via `sortInboxFiles`, with per-card `Add`, header `Add all`, and bottom preview panel.
- Added `queuedAwaitingLabel` helper displaying `waiting on <slug> (<status>)`, `awaiting cell`, or `awaiting` on queued cards.
- Added isolated `localStorage` helper `integration/archived-storage.ts` keyed by target (`machine` + `cwd`), guarded against missing globals, `checking()`, and invalid JSON.
- Extended `partitionOrdersForBoard(orders, archivedSlugs?)` and added `delivered` to `HISTORY_FILTERS` so archived delivered orders move to History without altering `order.status`.
- Added `archiveOrder` and `unarchiveOrder` on `DashboardFacade`, reloading archived slugs on init and `selectTarget`.
- Added `Archive` on delivered cards/detail and `Unarchive` on archived delivered rows/detail in History.
