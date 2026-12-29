---
scope: runners/genba-dashboard
summary: Slim genba-dashboard core and remove legacy polling fallbacks
why: Factory client snapshot and SSE stream replaced legacy CLI polling, leaving dead fallback code and overgrown facade and queue view files.
date: 2026-12-29
sources:
  - packages/herdr-genba-mod/src/modules/genba-dashboard/core/facade.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/core/connection-controller.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/queue-view.ts
tags: [genba-dashboard, refactor, cleanup]
---

- Deleted `core/actions/events-loop.ts`, `ACTIVITY_REFRESH_MS`, `EVENTS_WAIT_*` constants, `WaitedEvent`, and `EventsWaitResult`.
- Removed `refreshLegacy`, `refreshActivity`, and `snapshotSupported` runtime gating from `core/actions/refresh.ts` and `presentation/main.ts`.
- Trimmed dead CLI repository methods (`getVersion`, `getQueue`, `getInbox`, `getIncidents`, `getStats`, `getActivity`, `waitEvents`) and unused parsers in `integration/mappers.ts`.
- Inlined `isUnsupportedCommand` in `integration/genba-client.ts` to keep tunnel capability probing local.
- Extracted tunnel connect/disconnect, machine gating, SSE stream, reconnect backoff, and pause/resume into `core/connection-controller.ts` and `core/tunnel-events.ts`.
- Split `presentation/queue-view.ts` into `presentation/queue/{awaiting-column,inbox-detail,kanban-column,order-card,order-detail}.ts` with inline exports and no barrel file.
- Updated `mappers.test.ts` and `facade.test.ts`, and added `connection-controller.test.ts`.
