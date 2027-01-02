---
title: genba orders publish validation, idempotency, and partial-failure invariants
summary: Pre-forge validation runs before listIssues; existing open labeled issues skip duplicates and resolve parents; --delete removes files per-issue after createIssue succeeds
sources:
  - apps/gemba-core/src/cli/services/orders-publish.ts
  - apps/gemba-core/src/cli/services/orders-reader.ts
  - apps/gemba-core/src/cli/commands/orders.ts
  - apps/gemba-core/src/cli/commands-registry.ts
  - apps/gemba-core/src/__tests__/orders-publish.test.ts
paths:
  - apps/gemba-core/src/cli/services/orders-publish.ts
  - apps/gemba-core/src/cli/services/orders-reader.ts
  - apps/gemba-core/src/cli/commands/orders.ts
  - apps/gemba-core/src/cli/commands-registry.ts
verifiedAt: d5f8fd1
---
# genba orders publish invariants

See [issue-orders-sync-and-labels](./20261229-111037-issue-orders-sync-and-labels.md) and [Order Lifecycle](../../knowledge/order-lifecycle.md).

- `validateOrdersForPublish` runs before `forge.listIssues`: rejects duplicate slugs, lines not in repo `.genba/lines/` or `BUILTIN_LINES`, self-parents, and `@repo/line/secrets` findings with zero forge calls.
- `planOrdersPublish` resolves open issues matching `manifest.orders.label` via `existingIssuesBySlugOf` (swallowing non-parseable issues); matching batch slugs emit `skip` and reuse their `#<n>` for children; external parent slugs resolve to `#<n>`; missing parents and dependency cycles throw before any `createIssue` call.
- `sortTopologically` uses deterministic slug-sorted Kahn traversal.
- `runPublish` rewrites `depends_on` to `"#<parentIssueNumber>"` in YAML frontmatter (via `renderIssueBody`) and unlinks each local `.md` with `--delete` only after its `forge.createIssue` succeeds, leaving failed/remaining files for safe retry.
- `--dry-run` previews `create`/`skip` steps with zero forge writes and zero file deletions (even when `--delete` is passed).
- `--import` fetches newly created issue numbers plus their `parentIssueNumber` refs via `fetchIssueOrders` and calls `syncFetchedIssueOrders` only when `created.length > 0`.
