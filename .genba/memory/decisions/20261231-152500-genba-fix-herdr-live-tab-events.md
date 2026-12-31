---
scope: genba/herdr
summary: Fix Herdr Live tab SSE mapping and snapshot activity
why: Live tab dropped FactoryEvent SSE frames and wiped activity on every snapshot refresh.
date: 2026-12-31
---

- Added optional `activityLimit` query param (1-500, default 100) and optional `activity` array to `snapshotContract`.
- Added `recentEvents(limit, projectId?)` to `StorePort` and SQLite store, returning newest-first events and keeping host-wide events without `projectId`.
- Wired `recentEvents` into `snapshotProcedure` so initial load and tab refresh populate recent activity.
- Updated `toActivityEvent` in `genba-dashboard` to map `FactoryEvent` (`type`, `at`, `order`, `station`, `status`, `detail`) with cell id extraction while keeping legacy payloads working.
- Reused `toActivityEvent` in `normalizeActivityEvents` and forwarded `activityLimit` in `snapshotPathOf`.
- Omitted `activity` from `parseSnapshot` when absent and guarded `refresh.ts` and `tunnel-events.ts` to preserve existing `state.activity`.
