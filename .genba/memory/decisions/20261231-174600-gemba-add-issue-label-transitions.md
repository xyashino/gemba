---
scope: gemba/cli
summary: complete github issue label transitions
why: keep cross-host board labels consistent with lock refs and daemon state
date: 2026-12-31
sources:
  - apps/gemba-core/src/cli/services/issue-labels.ts
  - apps/gemba-core/src/cli/commands/pr.ts
  - apps/gemba-core/src/cli/commands/sync.ts
  - apps/gemba-core/src/cli/commands/incidents.ts
  - apps/gemba-core/src/cli/services/issue-orders-sync.ts
tags: [labels, multi-host, github, cli]
---

- Added `issue-labels.ts` helper for idempotent best-effort status label transitions, closed-PR cleanup, cancel cleanup, and stale running label reconciliation
- Wired closed (non-merged) PR cleanup into `runPrClose` and `runSync`: removes `genba:delivered` and `genba:host:*`, releases per-order lock ref when `planId === null` and issue is open
- Left merged PR issues untouched in `runSync`
- Wired `runIncidentResolve`: `retry_step`, `restart_from_step`, `restart_from_scratch` transition to `genba:queued`; `cancel` releases non-plan lock ref and strips active plus host labels
- Wired `reconcileStaleRunningLabels` into `syncFetchedIssueOrders` to fix `genba:running` owned by `currentHost` when daemon status is `queued` or `blocked`
- Respected `manifest.orders.syncStatusLabels === false` across all new forge label mutations
- Preserved `genba:order` and `genba:plan:*` labels during cleanup and kept `packages/factory` forge-free
