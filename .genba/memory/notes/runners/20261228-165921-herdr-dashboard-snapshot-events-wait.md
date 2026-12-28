---
title: herdr dashboard snapshot and events wait pitfalls
summary: Live-event refresh must omit --since-seq after bumping lastEventSeq; targetGeneration guards stale async results across target switches
paths:
  - packages/herdr-genba-mod/src/modules/genba-dashboard/configuration/constraints.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/core/actions/events-loop.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/core/actions/refresh.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/core/facade.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/integration/mappers.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/integration/repository.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/main.ts
sources:
  - packages/herdr-genba-mod/src/modules/genba-dashboard/core/actions/events-loop.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/core/actions/refresh.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/core/facade.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/integration/mappers.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/integration/repository.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/main.ts
  - .genba/memory/decisions/20261228-165140-runners-add-dashboard-snapshot-loop.md
verifiedAt: bb364d3
---

# herdr dashboard snapshot and events wait pitfalls

- Live-event refresh pitfall (caught in audit): `events-loop.ts` bumps `store.state.lastEventSeq = Math.max(..., parsed.seq)` before triggering `refreshDashboard`. That refresh must pass `{ forceSnapshot: true }` (sends no `--since-seq`); otherwise `genba snapshot --since-seq <newSeq>` returns `{ unchanged: true }` and drops the update.
  - Same for deferred refreshes triggered from `pendingRefresh` in `presentation/main.ts` when `busy` or `newOrderOpen` clears.
- `waitEvents(sinceSeq, timeoutMs)` passes `timeoutMs + EVENTS_WAIT_EXEC_BUFFER_MS` (`5000ms`) to `herdr.exec` so the CLI returns JSON `{ seq, timedOut, events }` before exec aborts.
- `targetGeneration` increments on `selectTarget` and all async handlers (`refreshDashboard`, `loadOrderDetail`, `refreshActivity`, `scheduleChecksRefresh`, `createEventsLoop`) discard results whose captured generation no longer matches.
- Legacy fallback: `isSnapshotUnsupported` matches exit code `2` or unknown-command/usage output, sets `snapshotSupported = false` for the current target, resets `lastEventSeq = null`, and routes refreshes through `refreshLegacy`.
- Polling split when `snapshotSupported === true`:
  - `getChecks()` runs fire-and-forget throttled by `CHECKS_REFRESH_MS` (`30000ms`), forced on manual refresh, target switch, and actions.
  - Fallback timer drops from `REFRESH_MS` (`10000ms`) to `FALLBACK_REFRESH_MS` (`30000ms`) so disk-only `orders/*.md` inbox edits and checks stay fresh.
  - The 3s `ACTIVITY_REFRESH_MS` poll is disabled; see [live activity note](./20261228-112417-herdr-dashboard-live-activity.md) for legacy behavior.
