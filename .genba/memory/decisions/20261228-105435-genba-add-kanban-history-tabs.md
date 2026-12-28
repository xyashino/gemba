---
scope: genba/dashboard
summary: Add Kanban queue board and History tab in dashboard
why: Separate active work orders from finished ones so the Queue tab stays focused and archived orders remain searchable in History
date: 2026-12-28
tags: [herdr, dashboard, kanban, history]
---

- Add `KANBAN_COLUMNS`, `HISTORY_FILTERS`, and `{ id: 'history', label: 'History' }` to `configuration/constraints.ts`
- Add `domain/board.ts` with `partitionOrdersForBoard` and `filterHistoryOrders` (newest-first, unknown statuses ignored)
- Extend `DashboardState`, `core/store.ts`, and `core/facade.ts` with `historyFilter`, `historyPage`, `selectHistoryFilter`, and `selectHistoryPage`
- Replace flat queue list in `presentation/queue-view.ts` with a 4-column scrollable Kanban board and below-board detail panel
- Add `presentation/history-view.ts` for `merged`, `closed`, and `cancelled` orders with status filters, pagination, and expandable details
- Update `presentation/tabs.ts` and `presentation/main.ts` to show `activeCount` on Queue, `history.length` on History, and route to the History view
- Add unit tests in `__tests__/board.test.ts` covering partitioning, unknown statuses, and history filtering
