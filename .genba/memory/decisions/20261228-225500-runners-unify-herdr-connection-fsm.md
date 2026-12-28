---
scope: runners
summary: Share Herdr machine state and switch dashboard to connection FSM
why: Gate remote dashboard calls on sidebar machine health, remove flat sync booleans, and manage local/SSH tunnels on demand
date: 2026-12-28
sources:
  - packages/herdr-genba-mod/src/shared/domain/genba-machine.ts
  - packages/herdr-genba-mod/src/modules/sheet-side-genba/upstream/spaces.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/domain/connection-fsm.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/integration/genba-client.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/core/facade.ts
tags: [herdr, dashboard, fsm, tunnel]
---

- Publish non-sensitive machine health (`name`, `target`, `via`, `state`, `why`, `hasGenba`) to `herdr.shared('genba.machines')` from `sheet-side-genba` on refresh, reconnect, and probe completion
- Replace dashboard flat sync booleans (`loading`, `activityLoading`, `snapshotSupported`, `pendingRefresh`, `eventsLoopActive`) with discriminated `ConnectionState` FSM
- Gate remote dashboard connections on `herdr.shared('genba.machines')` so offline or `needs_login` machines never invoke Factory or expose `Start Factory`
- Add `GenbaClient` wrapping `genba tunnel connect|disconnect --json` with in-memory bearer token, streaming `fetch` SSE, non-streaming loopback polling fallback, and `401`/`ECONNREFUSED` reconnect
- Preserve legacy `snapshot` + `events wait` fallback with `{ forceSnapshot: true }` when targeting older `genba` binaries without `tunnel` support
- Apply live events incrementally to `activity` and affected `orderDetails[slug]`, skipping `queue`/`inbox`/`stats` reloads on pure agent turns
- Pause and disconnect when `!window()?.visible` persists past `VISIBILITY_PAUSE_MS`, resuming when visibility returns
