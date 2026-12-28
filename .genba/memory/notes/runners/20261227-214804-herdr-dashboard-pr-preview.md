---
title: herdr genba-dashboard PR preview quirks
summary: Mod text-import .d.ts rule, local-only evidence images, URL guard, and diff cap
sources:
  - packages/herdr-genba-mod/src/mods.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/main.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/pr-preview-modal.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/core/actions/pr-preview.ts
paths:
  - packages/herdr-genba-mod/src/mods.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/**
verifiedAt: af559f7
---

# herdr `genba-dashboard` PR preview quirks

Related: [Forge getPrDetails and mergePr quirks](../forge/20261227-213203-pr-details-and-merge-quirks.md), [Architecture and Tooling](../../knowledge/architecture.md).

- New helper JS under `mods/genba-dashboard/` needs two things: entry in `DASHBOARD_MOD_FILES` (`packages/herdr-genba-mod/src/mods.ts`, imported with `{ type: 'text' }`) and matching `<name>.d.ts` stub (`declare const content: string; export default content;`) so `check-types` passes.
- `image()` only works for local absolute paths. `renderEvidences` renders `.evidences/<slug>/<file>` images only when `!target.machine && Boolean(target.cwd)`; remote machines show relative paths only.
- `openPreviewUrl` checks `isSafeHttpUrl` (`/^https?:\/\//i`) before running local `sh -c` (`xdg-open "$1" || open "$1"`).
- `renderDiff` caps display locally at `MAX_DIFF_LINES = 500` on top of forge 200 KB truncation (`pr.diffTruncated`).
- `Preview PR` shows on `delivered` and `blocked` orders with `prNumber`. Merge requires `status === 'delivered'` and `pr.state === 'open'` (two-click confirm); rebase allows any open PR.
- Escape key handling uses `cx.focus_handle()` created lazily in `openPrPreview` and attached to `#pr-preview-overlay` via `track_focus`.
