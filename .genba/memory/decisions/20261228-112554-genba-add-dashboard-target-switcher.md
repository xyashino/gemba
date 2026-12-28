---
scope: genba
summary: Add machine and repo switcher to genba-dashboard header
why: One dashboard tab can inspect and control any open local or remote genba repo without reopening tabs
date: 2026-12-28
tags: [herdr, dashboard, ui]
---

- Add `selectedTarget` and `targetPickerOpen` to `DashboardState` and store
- Add `discoverTargets`, `groupTargetsByMachine`, `formatTargetLabel`, and `isSameTarget` in `domain/targets.ts`
  - Deduplicates open `herdr` spaces by machine and folder path
  - Sorts local (`null`) first then remote machines alphabetically with folder basename labels
- Add `selectTarget`, `toggleTargetPicker`, and `closeTargetPicker` to `core/facade.ts`
  - `target()` and `resolveTarget()` prefer `selectedTarget` over `props()`/`spaces()` fallback
  - Resets `queue`, `inbox`, `incidents`, `stats`, `checksBySlug`, `orderDetails`, `selectedSlug`, `selectedInboxPath`, `page`, `confirmKey`, `version`, `prPreview`, `error`, `notice` then refreshes
- Replace static header machine label with clickable target picker trigger
  - Mount `renderTargetPopover` overlay at root in `presentation/main.ts` so dropdown paints above tabs and content with click-outside dismiss
- Add unit tests for target discovery and facade target-switch reset/reload
