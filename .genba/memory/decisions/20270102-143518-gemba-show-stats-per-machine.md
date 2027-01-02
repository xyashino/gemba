---
scope: gemba/herdr
summary: Display gemba-dashboard Stats tab per machine
why: Multi-machine pool needs separate LOCAL and VPS stats cards instead of a single unattributed totals snapshot
date: 2027-01-02
sources:
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/stats-view.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/facade.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/domain/models.ts
tags: [herdr, dashboard, stats, multi-machine]
---

- Group Stats tab into `LOCAL` then alphabetically ordered `VPS` machine sections from `facade.allMachines()`.
- Render machine label, version (when known), connection badge, totals cards (orders, jobs, retries, flaky, duration, cost/usage), status counts, and `byLine`, `byRunnerModel`, and `topOrders` tables when present.
- Show inline degraded or empty-range messages per machine card without hiding healthy machine stats or crashing on missing `usage` or `costUsd`.
- Update `selectStatsRange` in `core/facade.ts` to refresh all live machine sessions via `connection.refreshMachine` with `forceSnapshot: true` without aborting SSE streams.
- Extend `StatsTotals` and `StatsData` in `domain/models.ts` with optional `flakyChecks`, `byLine`, `byRunnerModel`, and `topOrders` fields matching what the Stats tab renders.
