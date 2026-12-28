---
scope: genba
summary: Add throttled release update button to genba-dashboard header
why: Surface newer GitHub Releases in the dashboard header and allow one-click confirmed updates
date: 2026-12-28
sources:
  - packages/herdr-genba-mod/src/modules/genba-dashboard/integration/repository.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/integration/mappers.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/core/store.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/core/actions/refresh.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/core/actions/order-actions.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/core/facade.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/header.ts
tags: [dashboard, update, ui]
---

- Added `checkUpdate()` (`genba update --check --json`) to `DashboardRepository` and `parseUpdateCheck()` to `integration/mappers.ts`.
- Stored `updateInfo: UpdateInfo | null` on `DashboardState` and `lastUpdateCheckAt: number | null` on `DashboardStore`.
- Throttled update checks inside `refreshDashboard` with `UPDATE_CHECK_COOLDOWN_MS` (5 minutes) so 10s background polls do not hit the GitHub API.
- Added optional `onSuccess` callback to `CliActionOptions` and `clearUpdateInfo()` on `DashboardFacade`.
- Rendered two-step `confirmButton` (`Update vX.Y.Z` -> `Confirm update?`) in `presentation/header.ts` when `updateInfo` is present, running `genba update` with a 60s timeout and clearing `updateInfo` only on success.
- Added unit tests for `parseUpdateCheck`, update check throttling, and update success/failure recovery.
