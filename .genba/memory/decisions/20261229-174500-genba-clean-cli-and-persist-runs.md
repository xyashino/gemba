---
scope: genba
summary: Clean up CLI groups and route one-off runs via daemon
why: Remove legacy UI-plumbing commands and record full token/cost/duration stats in SQLite for rebase, consolidate, and --no-deliver runs
date: 2026-12-29
sources:
  - packages/contracts/src/orders.contract.ts
  - packages/factory/src/db/migrations/0008_order_run_options.sql
  - packages/cell/src/runtime/loop.ts
  - apps/genba/src/cli/commands-registry.ts
  - apps/genba/src/cli/commands/orders.ts
  - apps/genba/src/standalone/rebase.ts
  - apps/genba/src/standalone/memory-consolidate.ts
tags: [cli, factory, stats, refactor]
---

- Reorganize `genba` CLI into 5 groups: Lifecycle, `order`, `pr`, `incident`, and `tunnel`/`herdr`/`memory`
- Fold `test pr` into `doctor --test-pr` and `config migrate` into `doctor --fix [--dry-run]`
- Remove `snapshot`, `events wait`, `watch --once`, and top-level aliases (`queue`, `checks`, `sync`, `rebase`, `orders`, `run`, bare `order <slug>`, bare `incident`)
- Hide `__endpoint` from `USAGE` and update `tunnel-manager.ts` remote discovery to `genba __endpoint --json`
- Add `orderRunOptionsSchema` and SQLite migration `0008_order_run_options`
  - Route `order run --no-deliver`, `pr rebase` (conflict path), and `memory consolidate` through `ensureDaemon` with persisted `runOptions` (including `fallbackLine`)
  - Record full token, cost, and duration metrics in `genba stats`
- Have `packages/cell/src/runtime/loop.ts` fall back to `assignment.order.runOptions` when `deps.*` is omitted
- Update `packages/herdr-genba-mod`, `.nitpick/skills/*`, `README.md`, and `docs/README.md` to match the cleaned CLI surface
