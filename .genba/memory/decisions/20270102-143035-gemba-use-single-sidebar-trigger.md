---
scope: gemba
summary: Use single global GEMBA trigger and dashboard space in sidebar
why: Global multi-machine gemba-dashboard makes per-machine triggers obsolete and needs strict space/tab focus
date: 2027-01-02
sources:
  - apps/gemba-herdr/src/shared/domain/gemba-space.ts
  - apps/gemba-herdr/src/modules/sheet-side-gemba/domain/gemba-spaces.ts
  - apps/gemba-herdr/src/modules/sheet-side-gemba/upstream/spaces.ts
  - apps/gemba-herdr/src/modules/sheet-side-gemba/__tests__/gemba-sidebar.test.ts
tags: [herdr, sidebar, dashboard]
---

- Remove per-machine `現場` triggers (`gembaTrigger` helper and call sites) from `sheet-side-gemba/upstream/spaces.ts`.
  - Keep top `GEMBA` button in `renderGembaTopTrigger` as single trigger for wide and narrow rail modes.
  - Omit empty `localHead` row in single-machine collapsed rail mode.
- Add `GLOBAL_DASHBOARD_SPACE_NAME` (`gemba:dashboard`) in `shared/domain/gemba-space.ts`.
  - `isDashboardSpace` matches both `gemba:dashboard` and legacy `genba:*:dashboard`.
  - `partitionMachineRows` excludes dashboard spaces from solo/gemba rows in both single-machine and multi-machine branches.
  - `syncTabsBar` reuses `isDashboardSpace`.
- Update `openDashboard` / `openGembaDashboard` to open or focus single local `gemba:dashboard` space with `mod: 'gemba-dashboard'`.
  - Select both space (`space.select`) and `dashboard` tab (`tab.select`) when dashboard tab already exists.
  - Attach `gemba-dashboard` tab cleanly when missing, guarding `tab.close` on `initialTabId`.
  - Match `waitForSpace` strictly by `s.name === dashboardName` on local machine `null`, dropping `!beforeIds.has(s.id)` race.
- Update `gemba-sidebar.test.ts` to cover global naming, active state, `openDashboard` tab selection/waiting, and removal of per-machine triggers.
