---
scope: genba
summary: Group Queue and Awaiting orders by planId with host claim guardrails
why: Multi-order plans and multi-VPS host claims need visual grouping, host ownership badges, and one-click plan import or unlock in genba-herdr.
date: 2026-12-31
sources:
  - apps/genba-herdr/src/modules/genba-dashboard/domain/plans.ts
  - apps/genba-herdr/src/modules/genba-dashboard/integration/mappers.ts
  - apps/genba-herdr/src/modules/genba-dashboard/integration/repository.ts
  - apps/genba-herdr/src/modules/genba-dashboard/presentation/queue/plan-group.ts
  - apps/genba-herdr/src/modules/genba-dashboard/presentation/queue/awaiting-column.ts
  - apps/genba-herdr/src/modules/genba-dashboard/presentation/queue/kanban-column.ts
tags: [genba-herdr, dashboard, plans, host-claim]
---

- Added pure plan grouping and host normalization helpers in `domain/plans.ts` (`groupByPlan`, `computePlanSummary`, `normalizeHost`, `isClaimedByOtherHost`, `resolveOrderHost`).
- Extended snapshot and inbox mappers to read `planId` and `host` fields and resolve `currentHost` from snapshot health or `genba server status --json`.
- Updated Queue and Awaiting columns to group orders sharing a `planId` under collapsible plan headers showing progress (`done/total`), running count, and owning host badge.
  - Standalone orders with null `planId` remain rendered outside plan groups.
  - Mixed delivered and open plans compute progress and ownership across the full inbox or queue list.
- Added host claim guardrails in Awaiting and Inbox detail views, disabling import controls and labeling them `Claimed by <host>` when claimed by another host.
- Wired one-click `Import plan` (`genba plan import <plan> --json`) and two-click `Unlock plan` (`genba plan unlock <plan> --json`) actions via the existing `confirmButton` primitive.
- Kept `apps/genba-herdr` isolated from `@repo/factory`, `@repo/cell`, and `@repo/forge`.
