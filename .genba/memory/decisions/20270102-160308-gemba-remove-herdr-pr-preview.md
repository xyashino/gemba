---
scope: gemba
summary: Remove PR preview and merge from herdr dashboard
why: Review and merge happen in GitHub/GitLab; dashboard only needs status, links, and conflict rebase
date: 2027-01-02
---

- Delete `pr-preview-modal.ts` and `core/actions/pr-preview.ts` from `apps/gemba-herdr`.
- Remove `prPreview`, `PrPreviewState`, `PrViewData`, `PrDetails`, `PrChangedFile`, `PrChecks`, `MergeMethod`, `MERGE_METHODS`, `PR_ACTION_TIMEOUT_MS`, `MAX_DIFF_LINES`, `getPrView`, `mergePr`, and `parsePrView`.
- Remove `previewFocus` and `onOpenPrPreview` threading from `main.ts`, `queue-view.ts`, `history-view.ts`, `kanban-column.ts`, `order-card.ts`, and `order-detail.ts`.
- Show draft, CI check, and `mergeableBadge` tones on delivered cards and order detail, with direct `Open PR` links gated by `isSafeHttpUrl`.
- Show `AI Rebase` button on delivered non-external PR cards and detail only when `mergeable === 'conflicting'`, stopping propagation on cards and disabling while `state.busy`.
- Replace `Preview PR` with `Open PR` in `history-view.ts` and guard PR URL links with `isSafeHttpUrl`.
- Keep `gc pr view`, `gc pr merge`, and `gc pr rebase` in `apps/gemba-core` unchanged.
