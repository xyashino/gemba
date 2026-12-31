---
scope: genba
summary: Refresh Herdr dashboard inbox on unchanged snapshots
why: Unchanged gc daemon snapshots returned early without fetching order inbox, so newly created GitHub order issues never appeared while daemon stayed idle.
date: 2026-12-31
tags: [herdr, dashboard, inbox]
---

- Add `INBOX_REFRESH_MS` (30s) in `configuration/constraints.ts`, `lastInboxAt` in `DashboardState`/`createDashboardStore`, and reset on target switch in `facade.ts`
- Add `getInbox` (`gc order inbox --json`) to `DashboardRepository` and export `parseInbox` in `mappers.ts`
- Add throttled `scheduleInboxRefresh` in `core/actions/refresh.ts`, bypassed on force refresh and guarded by `targetGeneration`; update `lastInboxAt` on full snapshots to avoid double-fetch
- Add facade tests covering unchanged-snapshot inbox refresh, throttle bypass on force refresh, and stale target generation filtering
