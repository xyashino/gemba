---
scope: gemba
summary: Finish frontmatter status removal after rebasing PR 263 onto main
why: Rebase introduced new callers of removed ParsedOrder.status and order command rename
date: 2027-01-02
---

- Removed `status` from `OrderDraftMeta` call in `apps/gemba-core/src/cli/commands/orders.ts`
- Removed `hasOnlyNonQueued` and `order.status === 'queued'` gating from `apps/gemba-core/src/cli/commands/plans.ts`
- Removed `status` from `ParsedOrder` fixture and switched `orders` to `order` in `apps/gemba-core/src/__tests__/orders-inbox-create.test.ts`
- Mapped `entry.statusLabel` into `InboxIssue.status` in `apps/gemba-herdr/src/modules/gemba-dashboard/integration/mappers.ts`
