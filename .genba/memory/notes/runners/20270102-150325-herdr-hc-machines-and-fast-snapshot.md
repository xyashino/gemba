---
title: herdr hc machine ls discovery and HTTP-only getSnapshot
summary: gemba-dashboard discovers pool from LOCAL plus hc machine ls --json, gates unreachable targets with hc why/host before connect, and strips inline CLI spawns from getSnapshot
sources:
  - apps/gemba-herdr/src/modules/gemba-dashboard/integration/hc-machines.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/integration/repository.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/connection-controller.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/actions/refresh.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/main.ts
  - apps/gemba-herdr/src/shared/domain/gemba-machine.ts
  - .genba/memory/decisions/20270102-150053-gemba-use-hc-machines-fast-snapshot.md
paths:
  - apps/gemba-herdr/src/modules/gemba-dashboard/**
  - apps/gemba-herdr/src/shared/domain/gemba-machine.ts
verifiedAt: 18742cb
---

# herdr hc machine ls discovery and HTTP-only getSnapshot

- **`hc machine ls --json` adapter** (`integration/hc-machines.ts`): `listHcMachines(execLocal, timeoutMs = 5000)` parses either JSON array or `{ machines: [] }`, deduplicates by trimmed `name`, normalizes unknown `state` to `'unreachable'`, preserves optional `host`, `target`, `why`, `version`. Returns `{ ok: false, error, machines: [] }` on non-zero exit, bad JSON, or missing `hc`. `toSharedMachineEntries` maps all entries with `hasGemba: true` and keeps `host`/`why`.
- **Pool discovery** (`presentation/main.ts`): `resolvePoolTargets` builds from `LOCAL` + `defaultTarget` + `hcMachines` instead of `spaces()` + `shared(SHARED_MACHINES_KEY)`. `syncHcPool` keeps prior `hcMachines` and sets `notice` on `hc` failure when `state.error` is unset. `sheet-side-gemba` still publishes `SHARED_MACHINES_KEY`.
- **Early host seed & unreachable gate** (`core/connection-controller.ts`, `shared/domain/gemba-machine.ts`): `SharedMachineEntry` has optional `host?: string`. `seedSessionHost` fills `session.host` from `getMachines()` before HTTP replies so `genba:host:<host>` matches early. `syncTargets` calls `evaluateMachineGate` before connecting; blocked targets run `applyMachineGate` (preserving `why`) and skip `toConnect`, leaving healthy siblings unaffected.
- **HTTP-only snapshot & local CLI routing** (`integration/repository.ts`): `getSnapshot` makes zero CLI spawns (inline `gc order inbox --json` and `gc server status --json` removed). `getChecks`, `getInbox`, `getOpenPrs`, `syncPrs`, `getPrView`, `mergePr`, and `rebasePr` run via `execLocal` (`runLocalGemba`) inside resolved repo `rootPath`, never `execTarget`.
- **Snapshot merge preservation** (`core/actions/refresh.ts`): preserves existing `store.state.inbox`/`lastInboxAt` and `store.state.currentHost`/`session.host` when HTTP snapshots omit them.
- **Related**: supersedes inline snapshot enrichment and `shared.json` discovery in [multi-machine pool](./20270102-123912-herdr-multi-machine-pool.md); see [decision](../../decisions/20270102-150053-gemba-use-hc-machines-fast-snapshot.md).
