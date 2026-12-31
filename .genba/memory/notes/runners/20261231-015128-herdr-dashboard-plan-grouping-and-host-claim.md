---
title: herdr genba-dashboard plan grouping and host claim guardrails
summary: "Plan groups use full queue/inbox counts, genba:host: normalization, snapshot host enrichment via server status, and cross-host import lockouts"
sources:
  - apps/genba-herdr/src/modules/genba-dashboard/domain/plans.ts
  - apps/genba-herdr/src/modules/genba-dashboard/integration/mappers.ts
  - apps/genba-herdr/src/modules/genba-dashboard/integration/repository.ts
  - apps/genba-herdr/src/modules/genba-dashboard/presentation/queue/plan-group.ts
  - apps/genba-herdr/src/modules/genba-dashboard/presentation/queue/awaiting-column.ts
  - apps/genba-herdr/src/modules/genba-dashboard/presentation/queue/kanban-column.ts
  - apps/genba-herdr/src/modules/genba-dashboard/presentation/queue/inbox-detail.ts
paths:
  - apps/genba-herdr/src/modules/genba-dashboard/**
verifiedAt: bac171e
---

# herdr genba-dashboard plan grouping and host claim guardrails

See [decision](../../decisions/20261231-014857-genba-add-plan-grouping-ui.md) and [slim architecture](./20261229-183800-herdr-dashboard-slim-architecture.md).

- `integration/repository.ts` enriches non-unchanged snapshots in parallel with `order inbox --json` and `server status --json`. `host` prefers `parsed.host`, then `health.host` (in `parseSnapshot`), then `parseServerHost`.
- `domain/plans.ts`:
  - `normalizeHost` strips `genba:host:` prefix and trims; empty values become `null`.
  - `isClaimedByOtherHost(host, currentHost)` returns `true` only when both normalized hosts are non-null and differ; unknown/offline host does not lock out actions.
  - `resolveOrderHost` checks `order.host`, then matching `inbox.issues` entry (by `issueNumber` or `slug`), then `currentHost`.
- `presentation/queue/plan-group.ts` tracks collapse state in `state.collapsedPlans` keyed by `<column>:<planId>` (e.g. `running:<planId>`, `awaiting:<planId>`).
- `computePlanSummary` runs over full `state.queue.orders` or `state.inbox.issues` (not filtered column subset) so mixed delivered+open plans keep accurate `done/total` and `ownerHost`.
- Awaiting column and inbox detail disable `Add`/`Sync`/`Import plan` (label `Claimed by <host>`) and exclude other-host issues from `Add all`.
- `Import plan` runs `plan import <plan> --json`; `Unlock plan` renders when `ownerHost !== null` and uses two-click `confirmButton` (`unlock-plan:<planId>`) before running `plan unlock <plan> --json`.
