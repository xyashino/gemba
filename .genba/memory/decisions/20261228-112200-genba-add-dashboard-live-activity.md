---
scope: genba/dashboard
summary: Add Live activity feed tab backed by watch snapshot CLI
why: Surface recent cell and order timeline events inside genba-dashboard without blocking herdr exec()
date: 2026-12-28
tags: [herdr, dashboard, cli, activity]
---

- Add `genba watch --once [--limit <n>] [--cell <name>] [--order <slug>] [--json]` in `apps/genba/src/cli/commands/watch-full.ts` and `commands-registry.ts`
  - Reads existing cell timeline and crash logs via `timelineReader` and returns the latest N events newest-first
- Add `getActivity()` and `parseActivityEvents()` to `genba-dashboard` repository and mappers
- Add `{ id: 'activity', label: 'Live' }` tab, `activity` state, `activityFilter` (`all` / `cell` / `order`), and 3s polling in `main.ts` paused off-tab or when modals are open
- Add `presentation/activity-view.ts` with color-coded kind badges, order slugs, station labels, and clickable cell ids jumping via `run('space.select', { id })`
- Add unit tests for the CLI snapshot flag, `parseActivityEvents`, and facade activity refresh
