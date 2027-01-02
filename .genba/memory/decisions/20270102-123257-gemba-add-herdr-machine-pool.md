---
scope: gemba
summary: Replace single-target dashboard state with multi-machine pool
why: Keep local and remote VPS Factory sessions live simultaneously without cross-machine teardown
date: 2027-01-02
sources:
  - apps/gemba-herdr/src/modules/gemba-dashboard/domain/models.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/integration/gemba-client.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/connection-controller.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/store.ts
tags: [herdr, dashboard, multi-machine, sse]
---

- Key `DashboardState.machines` by normalized `MachineId` with `local` ordered first and VPS sorted alphabetically
  - Each `MachineSession` owns connection FSM, tunnel URL, `version`, `projects[]`, `orders`, `incidents`, `cells`, `stats`, `activity`, and `lastEventSeq`
- Refactor `createGembaClient` to store endpoints, tokens, and SSE `AbortController` per `MachineId`
- Refactor `createConnectionController` to isolate connect, reconnect backoff, offline/login gates, and disconnect per machine
  - Pause/resume affects all SSE streams and replays each with its own `lastEventSeq`
  - Target switch projects cached session without tearing down sibling tunnels
- Route `DashboardRepository.getSnapshot` by `machineId` and keep local CLI inbox/server lookups strictly on `local`
- Map `projects[]` and `health.version` from snapshot payloads into each `MachineSession`
- Expose `localMachine`, `vpsMachines`, `allOrders`, `allIncidents`, and `onlineCount` selectors from store and facade
- Initialize and refresh the pool in `presentation/main.ts` from `discoverTargets(spaces())` and `readSharedMachines`
