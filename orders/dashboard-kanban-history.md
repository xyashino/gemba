---
title: Add Kanban board queue view and separate History tab in genba-dashboard
line: standard
type: feat
priority: high
---

## Objective

Convert the `genba-dashboard` `Queue` tab into a 4-column Kanban board for active orders (`Queued`, `Running`, `Blocked`, `Delivered`) and move finished orders (`merged`, `closed`, `cancelled`) into a dedicated `History` tab.

## Context

- `packages/herdr-genba-mod/src/modules/genba-dashboard/` follows a strict layered TypeScript layout (`configuration/`, `domain/`, `integration/`, `core/`, `presentation/`, `__tests__/`).
- `presentation/queue-view.ts` currently shows all orders (including old merged/closed/cancelled ones) in a flat paginated list.
- `configuration/constraints.ts` defines `TABS`, `STATUS_FILTERS`, and `PAGE_SIZE`; `presentation/tabs.ts` and `presentation/main.ts` render tab badges and switch active views.

## Requirements

- Add `KANBAN_COLUMNS` (`queued`, `running`, `blocked`, `delivered`), `HISTORY_FILTERS` (`all`, `merged`, `closed`, `cancelled`), and `{ id: 'history', label: 'History' }` to `TABS` in `configuration/constraints.ts`.
- Create `domain/board.ts` with pure functions:
  - `partitionOrdersForBoard(orders)` returning `{ activeCount, columns: Record<KanbanColumnId, OrderItem[]>, history: OrderItem[] }` (newest-first within each column/list).
  - `filterHistoryOrders(history, filter)` filtering archived orders by `HistoryFilter`.
- Extend `DashboardState` (`domain/models.ts`), `core/store.ts`, and `core/facade.ts` with `historyFilter`, `historyPage`, `selectHistoryFilter`, and `selectHistoryPage`.
- Update `presentation/queue-view.ts` to render:
  - Running cells strip (clickable to jump to cell space).
  - 4 side-by-side scrollable Kanban columns (`Queued`, `Running`, `Blocked`, `Delivered`) with column count badges and compact order cards (slug, title, line, CI badge, `#PR`, quick `Preview PR` button on delivered/blocked cards).
  - A selected-order detail panel below the board when a card is clicked (showing priority, `waitingOn`, clickable PR URL, station steps, body, `Preview PR`, `Rebase`, and `Cancel order`).
- Create `presentation/history-view.ts` to render archived orders (`merged`, `closed`, `cancelled`) with status filter buttons, pagination (`PAGE_SIZE`), and expandable order details.
- Update `presentation/tabs.ts` and `presentation/main.ts` so `Queue` badge shows `activeCount` and `History` badge shows `history.length`.
- Add unit tests in `packages/herdr-genba-mod/src/modules/genba-dashboard/__tests__/board.test.ts` covering active/history partitioning and history filtering.
- Add one ADR entry in `.genba/memory/decisions/`.

## Done when

- [ ] `Queue` tab displays a 4-column Kanban board containing only active orders (`queued`, `running`, `blocked`, `delivered`)
- [ ] `History` tab displays `merged`, `closed`, and `cancelled` orders with status filters, pagination, and expandable details
- [ ] Clicking any Kanban card shows its detail panel and actions (`Preview PR`, `Rebase`, `Cancel order`)
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
