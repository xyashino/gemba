---
title: Single global gemba:dashboard space and sidebar trigger invariants
summary: "Sidebar keeps one top GEMBA trigger opening local gemba:dashboard, matches legacy genba:*:dashboard via isDashboardSpace, and waits strictly by space name"
sources:
  - apps/gemba-herdr/src/shared/domain/gemba-space.ts
  - apps/gemba-herdr/src/modules/sheet-side-gemba/domain/gemba-spaces.ts
  - apps/gemba-herdr/src/modules/sheet-side-gemba/upstream/spaces.ts
  - apps/gemba-herdr/src/modules/sheet-side-gemba/__tests__/gemba-sidebar.test.ts
  - .genba/memory/decisions/20270102-143035-gemba-use-single-sidebar-trigger.md
paths:
  - apps/gemba-herdr/src/shared/domain/gemba-space.ts
  - apps/gemba-herdr/src/modules/sheet-side-gemba/**
verifiedAt: 80838dd
---

# Single global gemba:dashboard space and sidebar trigger invariants

Updates dashboard trigger and naming details from [herdr sidebar Genba trigger](./20261228-110300-herdr-sidebar-genba-trigger.md) and [gemba-herdr rename](./20261231-163900-gemba-herdr-rename-and-protocol-labels.md). See [ADR 20270102-143035-gemba-use-single-sidebar-trigger](../../decisions/20270102-143035-gemba-use-single-sidebar-trigger.md).

- `GLOBAL_DASHBOARD_SPACE_NAME` is `gemba:dashboard` on local machine `null`. `dashboardSpaceNameFor()` returns `GLOBAL_DASHBOARD_SPACE_NAME`.
- `isDashboardSpace(name)` matches both `gemba:dashboard` and legacy `genba:*:dashboard`. `partitionMachineRows` and `syncTabsBar` reuse it so legacy dashboard spaces stay excluded from solo/gemba rows and tab-bar sync still hides tabs.
- Per-machine `gembaTrigger` badges removed from `sheet-side-gemba/upstream/spaces.ts`; only top `GEMBA` trigger remains across wide and narrow rail modes (empty `localHead` omitted when collapsed).
- `openGembaDashboard(cx)` invariants:
  - Existing space: call `space.select` and also `tab.select` when `dashboard` tab exists (else attach `gemba-dashboard` tab).
  - Attaching tab: guard `tab.close` on `initialTabId` when space has no initial tab.
  - `waitForSpace`: match strictly on `(s.machine ?? null) === null && s.name === dashboardName`. Never use `!beforeIds.has(s.id)` or unrelated new spaces can receive dashboard tab.
