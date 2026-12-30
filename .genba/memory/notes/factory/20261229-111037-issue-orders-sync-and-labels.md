---
title: Issue-backed orders sync, refs, and label transitions
summary: Invariants for issue slug/ref parsing, queued/blocked sync, activeIssueNumbers cancel, Closes #N, and warning-only label sync
sources:
  - packages/line/src/manifest.ts
  - packages/line/src/order.ts
  - packages/factory/src/db/schema.ts
  - packages/factory/src/application/procedures/orders/import-orders.procedure.ts
  - packages/cell/src/runtime/loop.ts
  - packages/cell/src/runtime/station-deliver.ts
  - apps/genba-core/src/cli/commands/orders.ts
paths:
  - packages/line/src/order.ts
  - packages/line/src/manifest.ts
  - packages/factory/src/application/procedures/orders/**
  - packages/cell/src/runtime/station-deliver.ts
  - packages/cell/src/runtime/loop.ts
  - apps/genba-core/src/cli/commands/orders.ts
verifiedAt: f1ecdbf
---
# Issue-backed orders sync, refs, and label transitions

See [Order Lifecycle](../../knowledge/order-lifecycle.md), [Forge Delivery and Safety](../../knowledge/forge-delivery-and-safety.md), and [issue-api-quirks](../forge/20261229-104612-issue-api-quirks.md).

- `manifest.orders` defaults to `{ label: 'genba:order', syncStatusLabels: true, pollIntervalSeconds: 0 }`; `pollIntervalSeconds` is reserved for future daemon polling.
- `parseOrderIssue` derives `<number>-<slugified-title>` capped at `60` chars (falling back to `<number>` when title slugifies empty); frontmatter `slug` overrides it.
- `depends_on` / `parent` accept `<slug>`, `#<number>`, or positive integer; `resolveIssueOrderRefs` resolves `#<number>` across both known DB orders and the current batch, throwing on missing refs.
- `importOrders` updates existing orders only when status is `queued` or `blocked` and a field changed (`running`, `delivered`, `merged`, `closed`, `cancelled` are skipped). It runs `findSecrets` and `context.lineOf(next.line)` on updates too.
- `cancelIssueNumbers` and `activeIssueNumbers` cancel only `queued` orders with non-null `issueNumber`, cascading to queued descendants via `cancelQueuedDescendants`; `genba orders import` sends `activeIssueNumbers` only on full sync (no issue-number args).
- `station-deliver.ts` no longer deletes `orders/<slug>.md`; when `order.issueNumber` is set, `withClosingIssue` reserves space for `\n\nCloses #<n>` inside the PR body `fit(budget)`.
- `syncIssueStatusLabels` runs only when `deliversOf(job)`, `manifest.orders.syncStatusLabels`, and `issueNumber` are set: `running` in `loop.ts` (for non-deliver/non-escalate stations), `delivered` in `runDeliverStation`, and `blocked` in `runEscalation`. Label errors become warnings and never fail the job.
- `runEscalation` posts `redactSecrets(blocksBody(...).full)` directly to `forge.commentIssue` when `issueNumber` is set; `upsertAndonIssue` is used only when `issueNumber` is null (e.g., local `--once` files).
- `genba run <target>` requires `#<n>` or `<n>` (local `.md` paths remain `--once` only).
