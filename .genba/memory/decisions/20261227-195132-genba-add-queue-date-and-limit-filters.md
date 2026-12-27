---
scope: genba
summary: Add date window and limit filters to genba queue
why: Default queue output should show only the 5 newest orders from the last 7d while keeping GET /orders backward compatible
date: 2026-12-27
sources:
  - packages/contracts/src/orders.contract.ts
  - packages/factory/src/application/procedures/orders/list-orders.procedure.ts
  - apps/genba/src/cli/services/factory-queries.ts
  - apps/genba/src/cli/commands/orders.ts
  - apps/genba/src/cli/commands-registry.ts
tags: [cli, orders, filtering]
---

- Extend `listOrdersContract.in.query` with optional non-empty `since` and `until` strings
- Parse `since` and `until` via `parseSince` in `listOrdersProcedure` using `nowOf(ctx)`
  - Return 400 on invalid values or when `sinceIso > untilIso`
  - Filter by `order.createdAt` only when bounds are provided, keeping unfiltered `GET /orders` unchanged for `genba incident`
- Add optional `OrderFilters` (`since`, `until`) to `allOrders` using `URLSearchParams`
- Add `--since`, `--until`, `--limit`, and `--all` flags to `genba queue` and update `USAGE`
  - Default to `since=7d` and `limit=5`, sorting newest first by `createdAt` (reverse insertion order on ties)
  - Omit implicit `7d` lower bound when only `--until` is supplied
  - Reject non-positive/non-integer `--limit` and `--all --limit` before calling daemon
