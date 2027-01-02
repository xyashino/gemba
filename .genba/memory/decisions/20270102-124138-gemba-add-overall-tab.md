---
scope: gemba/herdr
summary: Redesign dashboard header and add Overall tab for machines
why: Replace top target picker and repo action buttons with minimal header and per-machine cards showing version, stats, and controls.
date: 2027-01-02
sources:
  - apps/gemba-herdr/src/modules/gemba-dashboard/configuration/constraints.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/header.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/overall-view.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/tabs.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/actions/machine-actions.ts
---

- Added `overall` as first and default tab in `TABS` and `createDashboardStore`.
- Stripped `header.ts` to brand, online machine count, busy/loading summary, and `Refresh`.
  - Removed `target-picker-trigger`, `renderTargetPopover`, `+ New Order`, `Pull`, `Sync`, `Rebase`, `Clean`, `Cells -/+`, and `Start`/`Stop`.
- Removed blank order creation flow (`core/actions/new-order.ts`, `presentation/new-order-modal.ts`, and dead facade/state fields).
- Added `presentation/overall-view.ts` rendering `LOCAL` section first, then `VPS` machines.
  - Each card shows Factory HTTP `health.version` (or `version unknown`), connection badge, degraded hint with `Retry`, per-machine stats, repos, and open cells.
  - Relocated per-machine `Cells -/+` (`POST /api/v1/cells/scale`) and `Start`/`Stop` (`gc server start` / `POST /api/v1/shutdown`) onto each card.
  - Kept `[Open Cell]` calling `space.select` because `herdr-runtime.d.ts` only exposes `space.select` (no split/lock pane command).
- Updated `presentation/tabs.ts` so `Queue`, `History`, and `Incidents` badges aggregate across all machines in the pool.
