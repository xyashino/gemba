---
scope: genba/orders
summary: replace orders/*.md with forge issues in core, cli, and cell
why: single source of truth for work orders with live sync and PR closing
date: 2026-12-29
sources:
  - packages/line/src/manifest.ts
  - packages/line/src/order.ts
  - packages/contracts/src/orders.contract.ts
  - packages/factory/src/db/migrations/0007_order_issue_ref.sql
  - packages/factory/src/application/procedures/orders/import-orders.procedure.ts
  - packages/cell/src/runtime/station-deliver.ts
  - apps/genba/src/cli/commands/orders.ts
tags: [orders, forge, cli, cell]
---

- added manifest orders config block with label, syncStatusLabels, and pollIntervalSeconds defaults
- added parseOrderIssue and resolveIssueOrderRefs with #<n> dependency resolution and slug derivation
- added migration 0007_order_issue_ref.sql with nullable issue_number and issue_url columns
- extended importOrdersContract and procedure to update queued/blocked orders and cancel closed/unlabeled queued orders
- removed tracked orders/<slug>.md deletion from station-deliver.ts and appended Closes #<n> to delivered PR bodies
- synced genba:running, genba:delivered, and genba:blocked labels with warning-only failures
- posted scrubbed escalation comments directly on the order issue, keeping genba:andon fallback only when issueNumber is null
- updated CLI orders inbox/import/create and run to operate on forge issues, keeping local .md paths only for run --once
