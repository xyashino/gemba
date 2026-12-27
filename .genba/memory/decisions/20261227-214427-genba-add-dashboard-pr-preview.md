---
scope: genba/dashboard
summary: Add PR preview and merge overlay to genba-dashboard
why: Let users inspect diffs, CI, and evidence and merge or rebase PRs in Herdr
date: 2026-12-27
sources:
  - packages/herdr-genba-mod/mods/genba-dashboard/main.js
  - packages/herdr-genba-mod/mods/genba-dashboard/pr-preview.js
  - packages/herdr-genba-mod/src/mods.ts
tags: [herdr, dashboard, pr, merge]
---

- Add `Preview PR` button on delivered and blocked orders with a PR in `genba-dashboard`.
- Extract overlay rendering into `mods/genba-dashboard/pr-preview.js` with matching `pr-preview.d.ts` and register it in `DASHBOARD_MOD_FILES`.
- Load `genba pr view <slug> --json` and render title, state/draft badge, mergeable badge, CI checks, changed files (`+add/-del`), and scrollable colored diff.
- Render `.evidences/<slug>/` image previews via `image()` only when running on the local machine with a resolved `cwd`; show relative paths on remote machines.
- Add method selector (`squash`, `rebase`, `merge`), two-click `Merge PR` confirmation calling `genba pr merge`, `Rebase` calling `genba rebase`, and local `Open URL` action.
- Close the overlay on `Escape`, backdrop click, `Close` button, or after a successful merge, then refresh queue state.
