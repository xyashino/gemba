---
title: herdr confirmButton propagation and CliActionOptions.onSuccess
summary: confirmButton stops click propagation inside selectable cards; CliActionOptions.onSuccess runs after notice and before refreshDashboard
sources:
  - apps/genba-herdr/src/modules/genba-dashboard/presentation/primitives.ts
  - apps/genba-herdr/src/modules/genba-dashboard/core/actions/order-actions.ts
  - apps/genba-herdr/src/modules/genba-dashboard/presentation/queue/awaiting-column.ts
  - apps/genba-herdr/src/modules/genba-dashboard/presentation/queue/inbox-detail.ts
  - apps/genba-herdr/src/modules/genba-dashboard/domain/format.ts
paths:
  - apps/genba-herdr/src/modules/genba-dashboard/**
verifiedAt: a766064
---
# herdr confirmButton propagation and CliActionOptions.onSuccess

See [plan grouping and host claim](./20261231-015128-herdr-dashboard-plan-grouping-and-host-claim.md) and [decision](../../decisions/20261231-141500-genba-add-close-order-issue.md).

- `confirmButton` calls `e?.stop_propagation?.()` and `cx.stop_propagation()` so two-click actions inside selectable cards do not toggle card selection.
- `CliActionOptions.onSuccess?(stdout)` runs in `runCliAction` after setting `store.state.notice` and before `refreshDashboard`.
- `Close issue` / `Confirm close?` (`close-issue:<n>`, `danger: true`) runs `['order', 'close', '#<n>', '--json']`, formats via `formatCloseIssueNotice`, and clears `selectedInboxIssue` in `onSuccess` if it matches.
- Detail panel keeps `awaiting-detail-close-<n>` (`Close`, dismiss only) separate from `awaiting-detail-close-issue-<n>` (`Close issue`, closes forge issue).
