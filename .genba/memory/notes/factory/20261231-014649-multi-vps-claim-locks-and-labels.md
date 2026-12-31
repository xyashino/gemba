---
title: Multi-VPS git claim locks, orthogonal host labels, and plan ownership
summary: Unique commit-tree refs/genba/locks/* enforce atomic races without a hub; orthogonal status/host/plan labels and partial-failure rollback rules
sources:
  - packages/forge/src/git.ts
  - packages/line/src/claim-labels.ts
  - packages/cell/src/runtime/station-deliver.ts
  - apps/genba-core/src/cli/services/issue-orders-sync.ts
  - apps/genba-core/src/cli/services/issue-poller.ts
  - apps/genba-core/src/cli/commands/orders.ts
  - apps/genba-core/src/cli/commands/plans.ts
  - turbo.json
paths:
  - packages/forge/src/git.ts
  - packages/line/src/claim-labels.ts
  - packages/cell/src/runtime/station-deliver.ts
  - apps/genba-core/src/cli/services/issue-orders-sync.ts
  - apps/genba-core/src/cli/services/issue-poller.ts
  - apps/genba-core/src/cli/commands/orders.ts
  - apps/genba-core/src/cli/commands/plans.ts
verifiedAt: a86de7c
---
# Multi-VPS git claim locks, orthogonal host labels, and plan ownership

See [Order Lifecycle](../../knowledge/order-lifecycle.md), [issue-orders-sync-and-labels](./20261229-111037-issue-orders-sync-and-labels.md), [daemon-issue-poller](./20261229-112001-daemon-issue-poller.md), and [ADR](../../decisions/20261231-013600-genba-add-multi-vps-claim-locks.md).

- `acquireRemoteLock` in `packages/forge/src/git.ts` creates a unique commit via `git commit-tree <baseSha>^{tree} -p <baseSha> -m "genba-lock <fullRef> <uuid>"` and pushes non-forced (`--no-verify`) to `refs/genba/locks/<key>`. Pushing `<baseSha>` directly would succeed as a no-op when two hosts race from the same commit; unique commits force remote receive-pack rejection (`already_locked`).
- `releaseRemoteLock` treats `remote ref does not exist` as success (idempotent).
- `packages/line/src/claim-labels.ts` owns orthogonal label helpers (`genba:queued|running|blocked|delivered`, `genba:host:<slug>`, `genba:plan:<planId>`). `resolveHostSlug` checks explicit config, then `GC_HOST_NAME` (listed in `turbo.json` `globalEnv`), then `os.hostname()`, normalizing to lowercase `[a-z0-9-]` with `'host'` fallback.
- `statusTransitionOf` swaps only `ALL_STATUS_LABEL_NAMES`, preserving `genba:host:*` and `genba:plan:*`.
- `syncFetchedIssueOrders` skips issues matching `shouldSkipIssueForHost` (foreign `genba:host:*`, `genba:running`, `genba:blocked`, `genba:delivered`) before pushing locks, while `activeIssueNumbers` still uses unfiltered `rawIssues` on full sync so active/foreign-host orders are not cancelled.
- Pitfall: track `claimedOrders` separately from `acquiredLocks` in `syncFetchedIssueOrders`. When a batch imports multiple open issues in an unclaimed plan or mixes a new owned-plan issue with a standalone order, falling back from empty `claimedOrders` misses labeling subsequent or owned-plan issues (caught in audit attempt 1).
- Partial-failure rules: if `submitOrderBatch` throws after acquiring locks, `releaseLocksBestEffort` deletes acquired refs; if `forge.setIssueLabels` fails after enqueue, locks stay held and errors append to `warnings`.
- `releaseDeliveryLock` in `packages/cell/src/runtime/station-deliver.ts` releases `refs/genba/locks/order-<n>` immediately on delivery, but keeps `refs/genba/locks/plan-<planId>` while any other open issue carrying `genba:plan:<planId>` is not `genba:delivered`. Release errors become warnings.
- `order cancel` releases standalone order locks and strips active/host labels best-effort. `order unlock` and `plan unlock` skip label cleanup on issues already marked `genba:delivered`.
