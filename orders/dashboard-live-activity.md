---
title: Add live activity feed to genba-dashboard
line: standard
type: feat
priority: medium
---

## Objective

Add a `Live` activity view in `genba-dashboard` that surfaces recent daemon/cell timeline events and refreshes automatically on a fast interval so users can follow active station transitions without leaving `herdr-app`.

## Context

- `packages/herdr-genba-mod/src/modules/genba-dashboard/` currently polls `queue`, `inbox`, `incidents`, `stats`, and `checks` every 10s (`REFRESH_MS`).
- `apps/genba/src/cli/services/timeline-reader.ts` and `apps/genba/src/cli/commands/watch-full.ts` implement structured cell/order event history; `genba watch --json` streams NDJSON events from the daemon.
- `herdr`'s `exec()` returns `{ code, stdout, stderr }` once a command exits (it does not expose a streaming callback).

## Verify first

- Check `apps/genba/src/cli/commands/daemon.ts` (`runWatch`) and `apps/genba/src/cli/services/timeline-reader.ts` to confirm whether an existing bounded snapshot flag (e.g. `genba watch --json` or `genba timeline --json`) exists, or add a small `--limit <n> --once` / `events --json` snapshot option to the CLI so `exec()` returns immediately without hanging.

## Requirements

- Provide a non-blocking JSON snapshot command in `apps/genba` (or reuse an existing one) that returns the latest N factory/cell events (timestamp, kind, orderSlug, cellId, stationId, summary).
- Add `getActivity()` to `packages/herdr-genba-mod/src/modules/genba-dashboard/integration/repository.ts` and `parseActivityEvents()` to `integration/mappers.ts`.
- Add `{ id: 'activity', label: 'Live' }` to `TABS`, store `activity: ActivityEvent[]` and optional `activityFilter` (all / cell / order) in `core/store.ts` and `core/facade.ts`.
- Poll activity every 3s while the `Live` tab is active (pausing when another tab is open or modal is open).
- Create `presentation/activity-view.ts` displaying timestamped events with color-coded badges, order slug, cell id (clickable to jump to that cell's space), and summary.
- Add unit tests for the CLI snapshot output (if added) and for `parseActivityEvents` + facade activity refresh in `packages/herdr-genba-mod/src/modules/genba-dashboard/__tests__/`.
- Add one ADR entry in `.genba/memory/decisions/`.

## Done when

- [ ] `Live` tab displays recent factory and cell events with timestamps, order slugs, and cell links
- [ ] Events refresh automatically while the `Live` tab is active without hanging `exec()`
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
