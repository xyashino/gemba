---
title: Herdr Kanban board GitHub source of truth and external PR rules
summary: "buildBoardColumns drives Awaiting/Queued/Running/Blocked from inbox status labels, Delivered from openPrs on a 30s cadence, with foreign-host Unlock and numeric prNumber previews"
sources:
  - apps/gemba-herdr/src/modules/gemba-dashboard/domain/board.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/actions/refresh.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/actions/pr-preview.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/facade.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/integration/mappers.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/integration/repository.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/queue/order-card.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/queue/order-detail.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/pr-preview-modal.ts
paths:
  - apps/gemba-herdr/src/modules/gemba-dashboard/**
verifiedAt: e158232
---

# Herdr Kanban board GitHub source of truth and external PR rules

Extends [plan grouping and host claim](./20261231-015128-herdr-dashboard-plan-grouping-and-host-claim.md) and [gemba-herdr rename](./20261231-163900-gemba-herdr-rename-and-protocol-labels.md). See [ADR 20261231-175500-gemba-update-herdr-board-source](../../decisions/20261231-175500-gemba-update-herdr-board-source.md).

- `domain/board.ts`: `buildBoardColumns` drives `queue-view.ts` and `tabs.ts`.
  - `awaitingInboxIssues` filters `!issue.status && issue.state !== 'known'` so labeled issues do not duplicate in Awaiting.
  - `queued`/`running`/`blocked` come from `inbox.issues` matching status labels, overlaid with local `queue.orders` telemetry only when `!isClaimedByOtherHost(issueHost, currentHost)`; issue-less local orders (`order.issueNumber == null`) still merge into their local column.
  - `delivered` comes from `openPrs` (`state === 'open'`) merged with matching local order/inbox metadata; `history` stays `localPartition.history`.
  - Delivered fallback keeps local delivered open PRs absent from `openPrs`, deduplicated by `prNumber` and `slug`.
- Forge polling: `scheduleOpenPrsRefresh` runs `gc pr list --state open --json` on `OPEN_PRS_REFRESH_MS` (`30000 ms`, bypassed on forced refresh) even when `/api/v1/snapshot` returns `unchanged: true`, guarded by `targetGeneration`. `selectTarget` resets `openPrs = []` and `lastOpenPrsAt = null`.
- `parseOpenPrs` expects a raw JSON array and drops entries missing integer `number >= 1`, string `title`, or string `state`.
- External PRs (no `orderSlug` and no local order): synthetic slug `pr-<number>`, `isExternalPr: true`.
  - `toggleOrder` skips `loadOrderDetail` for external PR slugs.
  - `openPrPreview` passes `String(prNumber)` as `prRef` to `repo.getPrView`; merge/rebase actions stay disabled/hidden for `isExternalPr`.
- Foreign-host `queued`/`running`/`blocked` cards show `isForeignHost` host badge, disable local cancel in detail panel, and add two-click `Unlock` (`unlock-order:<issueNumber>`) calling `gc order unlock <n> --json` formatted by `formatOrderUnlockNotice`.
