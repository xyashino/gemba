---
title: herdr Stats tab per-machine rendering and range refresh
summary: selectStatsRange refreshes all live MachineSessions via refreshMachine(forceSnapshot) without disconnecting SSE; stats-view renders LOCAL then alpha VPS cards with degraded/cached/zeroed fallbacks
sources:
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/facade.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/domain/models.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/stats-view.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/__tests__/stats-view.test.ts
  - .genba/memory/decisions/20270102-143518-gemba-show-stats-per-machine.md
paths:
  - apps/gemba-herdr/src/modules/gemba-dashboard/**
verifiedAt: 05484b5
---

# herdr Stats tab per-machine rendering and range refresh

- **Pool-wide range refresh** (`core/facade.ts`): `selectStatsRange(range, notify)` sets `store.state.statsRange = range` and calls `connection.refreshMachine(id, notify, { forceSnapshot: true })` via `Promise.allSettled` for every session passing `isConnectionLive(session.connection)`. This sends `sinceSeq: null` and the new `statsRange` per machine without aborting SSE streams. When no live sessions exist, it falls back to `connection.refresh(notify, { forceSnapshot: true })`.
- **Optional breakdown types** (`domain/models.ts`): `StatsTotals` includes optional `flakyChecks?: number`; `StatsData` includes optional `byLine?: LineStats[]`, `byRunnerModel?: RunnerModelStats[]`, and `topOrders?: TopOrderStats[]`. Breakdown tables render only when non-empty.
- **Per-machine card rules** (`presentation/stats-view.ts`):
  - Renders `facade.allMachines()` split into `LOCAL` then `VPS` sections (never merges into an unattributed pool total).
  - Header shows `session.label`, first whitespace-delimited token of `session.version` (when known), and `connectionStatusLabel`.
  - Missing `stats?.totals`: live sessions show `'No stats recorded for the selected range.'`; non-live sessions show connection-specific degraded copy (`machine_offline`, `needs_login`, `no_daemon`, `error`, `reconnecting`) without hiding healthy machine cards.
  - Non-live sessions that still retain cached `stats.totals` render a degraded hint banner above their cached cards.
  - Missing numeric fields (`usage`, `costUsd`, `durationMs`) default cleanly (`0`, `$0.00`, `0s`, `0 in / 0 out`).
- **Related**: [multi-machine pool invariants](./20270102-123912-herdr-multi-machine-pool.md), [Overall tab invariants](./20270102-124730-herdr-overall-tab-and-machine-controls.md), and [decision](../../decisions/20270102-143518-gemba-show-stats-per-machine.md).
