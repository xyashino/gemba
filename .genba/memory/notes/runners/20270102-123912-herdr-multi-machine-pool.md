---
title: herdr gemba-dashboard multi-machine pool invariants and routing
summary: Pool keys sessions by normalized MachineId (local first, VPS alpha), isolates SSE/reconnect per machine, skips local CLI enrichment for non-local snapshots, and preserves sibling tunnels on target switch
sources:
  - apps/gemba-herdr/src/modules/gemba-dashboard/domain/models.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/store.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/connection-controller.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/facade.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/actions/refresh.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/integration/gemba-client.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/integration/repository.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/integration/mappers.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/main.ts
  - .genba/memory/decisions/20270102-123257-gemba-add-herdr-machine-pool.md
paths:
  - apps/gemba-herdr/src/modules/gemba-dashboard/**
verifiedAt: 7d9e29c
---

# herdr gemba-dashboard multi-machine pool invariants and routing

- **Keying & order** (`domain/models.ts`, `core/store.ts`): `machineIdOf` maps `null`, `undefined`, or blank names to `LOCAL_MACHINE_ID` (`'local'`), else `trim().toLowerCase()`. `compareMachineSessions` / `sortMachineSessions` keep `'local'` first and `'vps'` sorted alphabetically by `name ?? id`.
- **Legacy projection** (`core/store.ts`): `projectMachineToState` mirrors active `MachineSession` fields into flat `DashboardState` (`connection`, `error`, `version`, `currentHost`, `lastEventSeq`, `queue`, `incidents`, `stats`, `activity`) so existing tabs work unchanged. `allOrders` fills missing `order.host` with `session.host ?? session.id`.
- **Strict endpoint resolution** (`integration/gemba-client.ts`): `createGembaClient` tracks `{ url, token, target, streamController }` per `MachineId` in a `Map`. Passing `machineId` never falls back to another machine (returns `null` if absent). Omitting `machineId` resolves `defaultMachineId`, then `'local'`, then first entry. `disconnect(target)` closes only that machine; `disconnect()` closes all.
- **Local-only CLI enrichment** (`integration/repository.ts`): `getSnapshot` checks `connectedFor(opts.machineId)` (falling back to `connected` only if undefined) and runs local `gc order inbox --json` / `gc server status --json` **only** when `opts.machineId === LOCAL_MACHINE_ID`. Omitted or non-local `machineId` returns the raw HTTP snapshot JSON.
- **Per-machine isolation** (`core/connection-controller.ts`): Each machine has its own `MachineRuntime` (`streamAbort`, `reconnectAbort`, `reconnectAttempts`, `reconnecting`, `paused`) and `MachineSession.generation` (incremented on `disconnectMachine`). `recoverMachine` replaces `createTunnelReconnect` inside the controller (only the `TunnelConnectOutcome` type is still imported from `core/tunnel-reconnect.ts`).
- **Pause/resume & switch quirks**:
  - `pause()` sets `globalPaused = true`, aborts all streams/waits, disconnects all tunnels, and marks live sessions `activity: 'paused'`; `resume()` reconnects all runtimes via `Promise.allSettled`, each replaying SSE from its own `lastEventSeq`.
  - `resetForTargetSwitch()` only clears the active runtime's reconnect wait/attempts and `globalPaused`; sibling tunnels stay open.
  - `syncTargets()` always guarantees `'local'` in the desired set, disconnects/deletes removed machines, and reconnects only missing or `disconnected`/`machine_offline`/`needs_login`/`no_daemon`/`error` sessions.
- **Pool discovery & snapshot projects** (`presentation/main.ts`, `integration/mappers.ts`): `resolvePoolTargets` merges `discoverTargets(spaces())`, `defaultTarget`, and `readSharedMachines` entries with `hasGemba === true`, deduplicated by `machineIdOf`. `parseSnapshot` normalizes `raw.projects[]` (requires non-empty `id`, `name`, `rootPath`; defaults `adapter` to `'git-forge'` and `maxCells` to `1`) and omits `projects` when empty.
- **Related**: [slim dashboard architecture](./20261229-183800-herdr-dashboard-slim-architecture.md), [health/snapshot version and projects](../factory/20270102-122945-health-snapshot-version-and-projects.md), and [decision](../../decisions/20270102-123257-gemba-add-herdr-machine-pool.md).
