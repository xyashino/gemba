---
title: Issue label transitions for PR close/sync, incident resolve, and crash recovery
summary: issue-labels.ts centralizes idempotent best-effort transitions, closed-PR/cancel cleanup, and currentHost stale running reconciliation
sources:
  - apps/gemba-core/src/cli/services/issue-labels.ts
  - apps/gemba-core/src/cli/commands/pr.ts
  - apps/gemba-core/src/cli/commands/sync.ts
  - apps/gemba-core/src/cli/commands/incidents.ts
  - apps/gemba-core/src/cli/services/issue-orders-sync.ts
paths:
  - apps/gemba-core/src/cli/services/issue-labels.ts
  - apps/gemba-core/src/cli/commands/pr.ts
  - apps/gemba-core/src/cli/commands/sync.ts
  - apps/gemba-core/src/cli/commands/incidents.ts
  - apps/gemba-core/src/cli/services/issue-orders-sync.ts
verifiedAt: 21e1403
---
# Issue label transitions for PR close/sync, incident resolve, and crash recovery

See [Order Lifecycle](../../knowledge/order-lifecycle.md), [multi-vps-claim-locks-and-labels](./20261231-014649-multi-vps-claim-locks-and-labels.md), and [ADR](../../decisions/20261231-174600-gemba-add-issue-label-transitions.md).

- `apps/gemba-core/src/cli/services/issue-labels.ts` owns best-effort forge label helpers (`applyIssueLabelTransition`, `clearClosedPrIssue`, `clearCancelledOrderIssue`, `reconcileStaleRunningLabels`), keeping `packages/factory` forge-free.
- All helpers gate forge mutations on `manifest.orders.syncStatusLabels` and skip redundant `setIssueLabels` calls via `filterMissingTransition`.
- `clearClosedPrIssue` (called from `runPrClose` and `runSync` only when `status === 'closed'`, never `'merged'`) strips `genba:delivered` and `genba:host:*` on open issues while preserving `genba:order` and `genba:plan:*`. When `syncStatusLabels` is `false` or `getIssue` fails, it still runs best-effort lock release for standalone orders (`planId === null`); if `issue.state !== 'open'`, it returns early without releasing the lock or changing labels.
- `runIncidentResolve` maps `retry_step`, `restart_from_step`, and `restart_from_scratch` to `statusTransitionOf('queued', { host, planId })`, and `cancel` to `clearCancelledOrderIssue` (non-plan lock release plus `unlockRemovalsOf`). `escalate` skips label sync.
- `reconcileStaleRunningLabels` runs inside `syncFetchedIssueOrders` and updates open issues whose `genba:running` label matches `currentHost` (via `normalizeHostSlug`) when local daemon status is `queued` or `blocked`. Foreign-host labels are untouched.
- Forge/lock errors are surfaced as `warning:` lines to `deps.err` or `warnings[]` without failing the local CLI transition.
