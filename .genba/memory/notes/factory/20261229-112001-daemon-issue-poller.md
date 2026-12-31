---
title: Opt-in daemon issue poller and Factory onStarted hook
summary: Polling runs in apps/genba via FactoryOptions.onStarted with non-overlapping ticks, warning-only error retry, and shared issue-orders-sync helpers
sources:
  - packages/factory/src/start.ts
  - apps/genba-core/src/bin.ts
  - apps/genba-core/src/cli/services/issue-poller.ts
  - apps/genba-core/src/cli/services/issue-orders-sync.ts
  - apps/genba-core/src/cli/commands/orders.ts
paths:
  - packages/factory/src/start.ts
  - apps/genba-core/src/bin.ts
  - apps/genba-core/src/cli/services/issue-poller.ts
  - apps/genba-core/src/cli/services/issue-orders-sync.ts
  - apps/genba-core/src/cli/commands/orders.ts
verifiedAt: d976e60
---
# Opt-in daemon issue poller and Factory onStarted hook

See [Order Lifecycle](../../knowledge/order-lifecycle.md), [Boundaries](../../knowledge/boundaries.md), [issue-orders-sync-and-labels](./20261229-111037-issue-orders-sync-and-labels.md), and [ADR](../../decisions/20261229-111247-genba-add-daemon-issue-poller.md).

- Forge polling lives in `apps/genba-core/src/cli/services/issue-poller.ts` (wired in `apps/genba-core/src/bin.ts` `__daemon` branch), never in `packages/factory`.
- `FactoryOptions.onStarted` in `packages/factory/src/start.ts` passes `{ repoRoot, daemonUrl, cliToken }` and returns a stop callback invoked on `POST /shutdown`, `SIGINT`, `SIGTERM`, and after `stopped.promise`.
- A `stopping` guard ensures if shutdown fires while `await onStarted(...)` is in flight, the returned stop callback runs immediately once it resolves.
- `startDaemonIssuePoller` returns a noop when `.genba/config.json` is missing, invalid (logs warning), or `manifest.orders.pollIntervalSeconds <= 0` (supersedes prior note that `pollIntervalSeconds` was reserved).
- `startIssuePoller` uses `setInterval` with `inFlight` guard to skip overlapping ticks, logs warnings on rejected syncs without stopping (unless already stopped), and clears the timer on stop.
- Both `genba orders import` and the daemon poller share `apps/genba-core/src/cli/services/issue-orders-sync.ts` (`fetchIssueOrders`, `syncFetchedIssueOrders`, `syncIssueOrders`, `submitOrderBatch`, `knownByIssueOf`, `IssueOrderSyncError`).
