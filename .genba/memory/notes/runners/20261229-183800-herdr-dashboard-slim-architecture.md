---
title: herdr genba-dashboard slim architecture without legacy fallbacks
summary: Legacy CLI polling removed; connection lifecycle splits across connection-controller, tunnel-reconnect, and tunnel-events; queue UI splits under presentation/queue with no barrel exports
sources:
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/facade.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/connection-controller.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/tunnel-events.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/tunnel-reconnect.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/integration/gemba-client.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/integration/repository.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/queue-view.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/tabs.ts
  - .genba/memory/decisions/20261229-182514-runners-slim-genba-dashboard.md
paths:
  - apps/gemba-herdr/src/modules/gemba-dashboard/**
verifiedAt: 19458be
---

# herdr genba-dashboard slim architecture without legacy fallbacks

- Legacy CLI polling paths removed: `core/actions/events-loop.ts`, `ACTIVITY_REFRESH_MS`, `EVENTS_WAIT_*`, `refreshLegacy`, `refreshActivity`, and `snapshotSupported` gating.
  - Supersedes legacy polling details in [live activity note](./20261228-112417-herdr-dashboard-live-activity.md) and [snapshot/events-wait note](./20261228-165921-herdr-dashboard-snapshot-events-wait.md).
  - `activity` tab click in `presentation/tabs.ts` now calls `facade.refresh(notify, { forceSnapshot: true })`.
- `integration/repository.ts` keeps only local CLI/git/forge calls (`getChecks`, `syncPrs`, `getOrderDetail`, `getPrView`, `mergePr`, `rebasePr`, `pullRepo`, `openUrl`); `getSnapshot` returns `{ code: 2, stdout: '', stderr: 'snapshot removed' }`.
- `isUnsupportedCommand` is inlined in `integration/genba-client.ts` strictly for `genba tunnel` capability probing.
- Connection orchestration lives in:
  - `core/connection-controller.ts`: connect, disconnect, pause/resume, SSE subscription, target-switch reset.
  - `core/tunnel-reconnect.ts`: backoff retry loop, `applyMachineGate`, `setConnectionFailure`, `setConnectionNoDaemon`.
  - `core/tunnel-events.ts`: snapshot/event application and `sleepWithAbort`.
  - `targetGeneration` still guards all async tunnel events, snapshots, and reconnect attempts.
- Queue presentation splits into `presentation/queue/{awaiting-column,inbox-detail,kanban-column,order-card,order-detail}.ts` with inline exports and no barrel `index.ts`.
- Decision: [Slim genba-dashboard core and remove legacy polling fallbacks](../../decisions/20261229-182514-runners-slim-genba-dashboard.md).
