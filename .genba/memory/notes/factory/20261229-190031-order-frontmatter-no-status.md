---
title: Order frontmatter and inbox drop status and not_queued
summary: Open issue plus order label is sole import gate; legacy status keys parse silently and INBOX_STATE_ORDER omits not_queued
sources:
  - packages/line/src/order.ts
  - apps/gemba-core/src/cli/services/issue-orders-sync.ts
  - apps/gemba-core/src/cli/commands/orders.ts
  - apps/gemba-core/src/standalone/main.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/configuration/constraints.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/integration/mappers.ts
  - .nitpick/skills/create-order/SKILL.md
paths:
  - packages/line/src/order.ts
  - apps/gemba-core/src/cli/services/issue-orders-sync.ts
  - apps/gemba-core/src/cli/commands/orders.ts
  - apps/gemba-core/src/standalone/main.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/**
  - .nitpick/skills/create-order/SKILL.md
verifiedAt: f46484e
---
# Order frontmatter and inbox drop status and not_queued

See [ADR](../../decisions/20261229-185112-genba-remove-frontmatter-order-status.md), [issue-orders-sync-and-labels](./20261229-111037-issue-orders-sync-and-labels.md), and [herdr-dashboard-issue-orders](../runners/20261229-112900-herdr-dashboard-issue-orders.md).

- `frontmatterSchema` and `ParsedOrder` (`packages/line/src/order.ts`) omit `status`; legacy `status:` keys in markdown or issue frontmatter are ignored silently like other unknown keys.
- `syncFetchedIssueOrders` / `submitOrderBatch` (`apps/gemba-core/src/cli/services/issue-orders-sync.ts`) and `singleOrder` (`apps/gemba-core/src/standalone/main.ts`) import/run without checking frontmatter `status`; `IssueSyncResult` omits `notQueued`.
- `InboxState` is `ready | known | updated | invalid` (`apps/gemba-core/src/cli/commands/orders.ts`); `InboxItem`, `OrderDraftMeta`, and `genba orders create --json` omit `status`.
- `INBOX_STATE_ORDER` (`apps/gemba-herdr/src/modules/gemba-dashboard/configuration/constraints.ts`) is `ready`, `updated`, `invalid`, `known` (supersedes `not_queued` in prior note); `InboxIssue` and `normalizeInboxData` omit `status`.
- Factory runtime `orders.status` lifecycle and forge status label syncing are unchanged.
