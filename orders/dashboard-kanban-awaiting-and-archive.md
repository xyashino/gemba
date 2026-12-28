---
title: Move awaiting orders to Kanban, show queued state, and archive delivered
line: standard
type: feat
priority: medium
---

## Objective

Show unimported `orders/*.md` files as the first column before `Queued` on the `genba-dashboard` Kanban board (and remove the separate `Inbox` tab), clearly show why `queued` orders are awaiting execution (including when no idle cell is available), and let users archive/unarchive `delivered` orders via `localStorage` so archived items move from the Kanban board to `History`.

## Context

- `packages/herdr-genba-mod/src/modules/genba-dashboard/configuration/constraints.ts` defines `KANBAN_COLUMNS` (`queued`, `running`, `blocked`, `delivered`), `HISTORY_FILTERS` (`all`, `merged`, `closed`, `cancelled`), and `TABS` (`queue`, `history`, `activity`, `inbox`, `incidents`, `stats`).
- `packages/herdr-genba-mod/src/modules/genba-dashboard/domain/board.ts` exports `partitionOrdersForBoard` and `filterHistoryOrders`.
- `packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/queue-view.ts` renders the Kanban columns and the selected order detail panel.
- `packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/inbox-view.ts` renders the separate `Inbox` tab using `state.inbox?.files`, `sortInboxFiles`, and `['orders', 'import', ...paths]`.
- `packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/history-view.ts` renders finished orders with filter chips and pagination.
- `packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/tabs.ts` and `presentation/main.ts` wire the `inbox` tab.
- `packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/new-order-modal.ts` and `core/actions/new-order.ts` read `state.inbox?.lines`, so `state.inbox` must continue to be fetched from `snapshot` / `getInbox`.
- `packages/herdr-genba-mod/src/modules/sheet-side-genba/upstream/spaces.ts` and `sheet-tabs-genba/upstream/main.ts` already use `localStorage` for mod-local persistence.
- `packages/factory/src/application/procedures/orders/sync-prs.procedure.ts` only updates orders whose `status === 'delivered'`, so archiving must stay separate from `order.status`.
- Root repo rules enforce `repo/no-comments` and inline exports with top-to-bottom declaration order (constants, types/interfaces, private helpers, exported functions).

## Requirements

### 1. First Kanban column: Awaiting orders (`orders/*.md`), remove `Inbox` tab

- Remove `{ id: 'inbox', label: 'Inbox' }` from `TABS` in `configuration/constraints.ts`, and remove the `inbox` branch and `renderInbox` import from `presentation/main.ts` and `tabs.ts`. Remove `presentation/inbox-view.ts` if nothing else imports it.
- Keep `state.inbox` loading intact in `core/actions/refresh.ts` and `integration/repository.ts` (needed by both the new column and `new-order-modal.ts`).
- Add an `awaiting` (or `inbox`) column as the first column before `queued` on the Kanban board in `presentation/queue-view.ts`.
- Populate it with unimported files from `state.inbox?.files` where `file.state !== 'known'`, sorted via `sortInboxFiles`.
- Each card shows `file.slug`, `file.state` badge (`ready`, `invalid`, `not_queued`), optional `file.line`, and `file.error ?? file.title ?? file.path`.
- Provide an `Add` button on each `ready` card calling `['orders', 'import', file.path]`, stopping click propagation.
- Provide an `Add all` button in the column header when at least one `ready` file exists, calling `['orders', 'import', ...readyFiles.map((f) => f.path)]`.
- Clicking a card selects it via `facade.selectInboxPath(file.path)` and shows its metadata, error (if any), body preview, and `Add` button (when `ready`) in the bottom detail panel (clearing `selectedSlug` so only one detail panel renders at a time).
- Count unimported awaiting files accurately in the `Queue` tab badge (or keep `Queue` tab count clear as active orders + awaiting count; see Open decisions).

### 2. Second Kanban column: `Queued` awaiting state

- Newly imported orders already insert as `status: 'queued'` and trigger refresh/events, so they append automatically to the `Queued` column after `Add` / `Add all`.
- On every `queued` card in `presentation/queue-view.ts`, show an explicit awaiting badge:
  - If `order.waitingOn` is present: `waiting on <slug>` (with its status).
  - Else if there are no idle cells in `state.queue?.cells` (empty list or no cell with `state === 'idle'`): `awaiting cell`.
  - Else: `awaiting`.
- Keep `running` cards clearly distinguished with their existing running tone.

### 3. Archive `delivered` orders (localStorage, per repo target)

- Add a small storage helper inside `packages/herdr-genba-mod/src/modules/genba-dashboard/integration/` (isolated so it can be replaced by a backend API/DB column later) backed by `localStorage`, storing archived order slugs keyed by target (`machine` + `cwd`).
- Guard `localStorage` access against missing globals, `checking()`, and invalid JSON.
- Track `archivedSlugs: string[]` (or `Record<string, boolean>`) in `DashboardState` (`core/store.ts`), reloaded from storage on init and when switching target in `facade.selectTarget`.
- Expose `archiveOrder(slug: string)` and `unarchiveOrder(slug: string)` on `DashboardFacade` (`core/facade.ts`), updating state and persisting to `localStorage`.
- Extend `partitionOrdersForBoard(orders, archivedSlugs?)` in `domain/board.ts` (defaulting `archivedSlugs` to empty so existing callers stay compatible):
  - A `delivered` order whose slug is in `archivedSlugs` is excluded from `columns.delivered` and `activeCount`, and included in `history`.
  - Non-`delivered` statuses keep their current behavior.
- Add `delivered` to `HISTORY_FILTERS` (or add an `archived` filter matching archived `delivered` orders) so users can filter archived delivered orders in `History`.
- In `presentation/queue-view.ts`, add an `Archive` button on `delivered` cards (with `stop_propagation`) and in the selected detail panel for `delivered` orders.
- In `presentation/history-view.ts`, add an `Unarchive` button on archived `delivered` orders (visible in the row or selected detail panel) so they can return to the Kanban board.

## Open decisions

- `Queue` tab badge count | Default: keep `activeCount` for board-active orders (queued, running, blocked, unarchived delivered), or include awaiting inbox files if clearer in the UI.
- `History` filter name for archived delivered orders | Default: add `'delivered'` to `HISTORY_FILTERS` so it matches the actual `order.status` without inventing a fake status.

## Out of scope

- No changes to `packages/contracts`, `packages/factory`, database schema/migrations, or `apps/genba` CLI commands.
- Do not change `order.status` on archive (keeps `genba sync` tracking delivered PRs).
- Do not change the `Live`, `Incidents`, or `Stats` tabs.

## Done when

- [ ] Separate `Inbox` tab is removed from `TABS` and `main.ts`
- [ ] First column on the Kanban board shows unimported `orders/*.md` files (`file.state !== 'known'`) with per-card `Add`, header `Add all`, and preview on click
- [ ] Importing an awaiting order appends it automatically to the `Queued` column on refresh
- [ ] `Queued` cards show `waiting on <slug>` when blocked by a parent, `awaiting cell` when no idle cell exists, or `awaiting` otherwise
- [ ] `delivered` orders can be archived from the Kanban board and disappear from `Delivered` into `History`
- [ ] Archived slugs persist in `localStorage` per target (`machine` + `cwd`) across dashboard reloads and reset/reload cleanly on target switch
- [ ] Archived `delivered` orders can be unarchived from `History` back to the `Delivered` column
- [ ] Tests in `packages/herdr-genba-mod/src/modules/genba-dashboard/__tests__/` cover board partitioning with archived slugs, `queued` awaiting state helper logic, and facade archive/unarchive + target-switch reload
- [ ] `bun run --filter @repo/herdr-genba-mod test` passes
- [ ] `bun run --filter @repo/herdr-genba-mod lint` passes
- [ ] `bun run --filter @repo/herdr-genba-mod check-types` passes
- [ ] `bun run --filter @repo/herdr-genba-mod build` passes
- [ ] One ADR entry is added in `.genba/memory/decisions/`
