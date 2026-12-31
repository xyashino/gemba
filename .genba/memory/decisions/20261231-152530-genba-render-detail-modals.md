---
scope: genba/herdr
summary: Open Kanban order and awaiting issue details as centered modals
why: Inline bottom detail panels compressed Kanban columns and pushed previews to the viewport bottom edge
date: 2026-12-31
tags: [herdr, ui, modal, kanban]
---

- Removed inline `renderSelectedDetail` and `renderSelectedInboxDetail` from bottom of `renderQueue` in `queue-view.ts`
- Added `resolveSelectedQueueItem(state)` gating selection to `state.tab === 'queue'` and dropping missing items on refresh
- Wrapped `renderSelectedDetail` and `renderSelectedInboxDetail` in Balanced Pixel modal overlays with `#00000088` backdrop, `max_w(820)`, `max_h(640)`, `overflow_y_scroll()`, bevel border
- Wired backdrop click, inner `stop_propagation`, `Close` button, and `Escape` key via `detailFocus` handle
- Mounted detail modal in `main.ts` root above the board and below `renderPrPreview` and `renderNewOrderModal`
- Kept `history-view.ts` out of scope
