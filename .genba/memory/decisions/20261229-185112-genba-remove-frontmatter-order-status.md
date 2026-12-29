---
scope: genba
summary: Remove redundant status from order frontmatter and inbox
why: Open forge issue state plus order label is sole import gate; Factory owns runtime status
date: 2026-12-29
sources:
  - packages/line/src/order.ts
  - apps/genba/src/cli/services/issue-orders-sync.ts
  - apps/genba/src/cli/commands/orders.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/configuration/constraints.ts
  - .nitpick/skills/create-order/SKILL.md
tags: [orders, inbox, frontmatter]
---

- Removed `status` from `frontmatterSchema` and `ParsedOrder` in `packages/line/src/order.ts`; legacy `status:` keys are ignored silently
- Removed `order.status === 'queued'` and `notQueued` gating from `apps/genba/src/cli/services/issue-orders-sync.ts`
- Removed `status` and `not_queued` from `InboxState`, `InboxItem`, `OrderDraftMeta`, `genba orders inbox`, `genba orders import`, and `genba orders create --json` in `apps/genba/src/cli/commands/orders.ts`
- Removed `status` field from `ParsedOrder` literals in `apps/genba/src/standalone/memory-consolidate.ts` and `apps/genba/src/standalone/rebase-setup.ts`
- Removed `not_queued` and unused inbox `status` mapping from `packages/herdr-genba-mod/src/modules/genba-dashboard/`
- Removed `status` row and Finish check reference from `.nitpick/skills/create-order/SKILL.md` and synced `.agents/` via `bun run nitpick:sync`
- Left Factory runtime `orders.status` lifecycle and forge status label syncing unchanged
