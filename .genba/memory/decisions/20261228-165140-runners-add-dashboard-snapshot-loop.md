---
scope: runners/herdr-genba-mod
summary: Use snapshot and events wait loop in genba-dashboard
why: Replace 5+ parallel CLI polls with one snapshot call and live event wakeups while keeping legacy fallback for older binaries
date: 2026-12-28
sources:
  - packages/herdr-genba-mod/src/modules/genba-dashboard/integration/repository.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/integration/mappers.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/core/actions/refresh.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/core/actions/events-loop.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/main.ts
tags: [herdr, dashboard, snapshot, events-wait, polling]
---

- Add `getSnapshot` and `waitEvents` to `DashboardRepository` with `timeoutMs + 5000` exec buffer
- Add `parseSnapshot`, `parseEventsWait`, and `isSnapshotUnsupported` mappers
- Track `lastEventSeq`, `snapshotSupported`, `targetGeneration`, `pendingRefresh`, and `lastChecksAt` in store
  - Reset all on `selectTarget` and bump `targetGeneration` to discard stale responses
- Switch `refreshDashboard` to single `genba snapshot --json` call
  - Preserve state on `{ unchanged: true, seq }`
  - Decouple `getChecks()` behind 30s throttle (forced on manual refresh, target switch, actions)
  - Fall back to legacy parallel commands on exit 2 or unknown-command output
- Add guarded `createEventsLoop` helper and spawn in `presentation/main.ts`
  - Trigger immediate refresh on `events.length > 0`, defer via `pendingRefresh` while busy or modal open
  - Loop silently on `timedOut: true`, back off 5s on error, never overlap `waitEvents` calls
  - Keep 30s fallback timer when live loop active, 10s in legacy mode
  - Disable 3s `ACTIVITY_REFRESH_MS` poll when `snapshotSupported === true`
