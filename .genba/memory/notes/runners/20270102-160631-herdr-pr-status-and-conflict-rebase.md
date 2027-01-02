---
title: herdr PR status badges, Open PR links, and conflict-only AI Rebase
summary: Delivered cards/detail show PR status and safe Open PR links; AI Rebase renders only on conflicting non-external PRs
sources:
  - apps/gemba-herdr/src/modules/gemba-dashboard/integration/repository.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/history-view.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/queue/order-card.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/queue/order-detail.ts
paths:
  - apps/gemba-herdr/src/modules/gemba-dashboard/**
verifiedAt: 317700b
---

# herdr PR status badges, Open PR links, and conflict-only AI Rebase

Related: [PR preview removal decision](../../decisions/20270102-160308-gemba-remove-herdr-pr-preview.md), [Architecture and Tooling](../../knowledge/architecture.md).

- PR preview modal, in-app merge, `getPrView`, `mergePr`, and `parsePrView` are removed from `apps/gemba-herdr` (supersedes PR preview/merge behavior in [20261227-214804-herdr-dashboard-pr-preview.md](./20261227-214804-herdr-dashboard-pr-preview.md)). `gc pr view`, `gc pr merge`, and `gc pr rebase` in `apps/gemba-core` remain unchanged.
- `order-card.ts` and `order-detail.ts` render `draft` (`order.isDraft`), `mergeableBadge` (`order.mergeable && order.mergeable !== 'unknown'`), and `CI: <state>` (`!isExternalPr`).
- Direct PR links and `Open PR` buttons (`card-open-pr-<slug>`, `open-pr-<slug>`, `history-open-pr-<slug>`) render only when `isSafeHttpUrl(order.prUrl)` is true.
- `AI Rebase` (`card-rebase-<slug>`, `rebase-<slug>`) renders only when `order.status === 'delivered' && !isExternalPr && Boolean(order.prNumber) && order.mergeable === 'conflicting'`, disabled while `Boolean(state.busy)`.
- Card `Open PR` and `AI Rebase` click handlers call both `e?.stop_propagation?.()` and `cx.stop_propagation()` to avoid toggling card selection.
