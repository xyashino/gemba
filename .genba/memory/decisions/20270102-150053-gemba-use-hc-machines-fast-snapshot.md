---
scope: gemba/herdr
summary: Use hc machine ls directly and decouple inbox from snapshot
why: Remove stale shared.json lag and inline CLI spawns so snapshots stay fast HTTP-only calls while healthy machines remain unblocked
date: 2027-01-02
sources:
  - apps/gemba-herdr/src/modules/gemba-dashboard/integration/hc-machines.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/integration/repository.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/connection-controller.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/actions/refresh.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/main.ts
tags: [herdr, dashboard, snapshot, multi-machine]
---

- Added `hc-machines.ts` to run and parse `hc machine ls --json` (`name`, `host`, `target`, `state`, `why`, `version`) with graceful degradation when `hc` is missing or fails.
- Switched `gemba-dashboard` machine discovery in `main.ts` from `spaces()` + `shared(SHARED_MACHINES_KEY)` to `LOCAL` plus `hc machine ls --json` with no extra config file.
- Left `sheet-side-gemba` untouched because it still publishes `SHARED_MACHINES_KEY`.
- Reconciled machine sessions in `connection-controller.ts` when machines transition between `connected` and `unreachable` without disconnecting unaffected machines, and seeded `session.host` from `hc` before HTTP replies.
- Removed inline `gc order inbox --json` and `gc server status --json` spawns from `getSnapshot()` so snapshots stay strictly HTTP over the Factory tunnel.
- Routed repo-scoped local CLI calls (`getInbox`, `getOpenPrs`, `getChecks`, `syncPrs`, `getPrView`, `mergePr`, `rebasePr`) through `execLocal` inside the resolved repo `rootPath`.
- Preserved existing polled `inbox` and `host` in `refresh.ts` when HTTP snapshots omit them.
