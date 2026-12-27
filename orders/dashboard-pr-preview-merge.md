---
title: Add PR preview and merge overlay to genba-dashboard
line: standard
type: feat
priority: medium
depends_on: cli-pr-view-and-merge
plan: genba-dashboard-controls
---

## Objective

Add an interactive PR Preview and Merge view in `genba-dashboard` so users can inspect diffs, CI checks, and evidence screenshots, and merge or rebase delivered PRs directly inside Herdr.

## Context

- `packages/herdr-genba-mod/mods/genba-dashboard/main.js` renders Queue, Incidents, and Stats using `gpui-kit`, `gpui-base`, and `herdr` (`exec`, `openOverlay`, `image`).
- `packages/herdr-genba-mod/src/mods.ts` bundles all files in `DASHBOARD_MOD_FILES`.
- Parent order `cli-pr-view-and-merge` provides `genba pr view <slug> --json` and `genba pr merge <slug> [--method ...] [--json]`.

## Verify first

- Check `packages/herdr-genba-mod/mods/genba-dashboard/main.js` current state and any helper files added to `DASHBOARD_MOD_FILES` in `packages/herdr-genba-mod/src/mods.ts`.
- Verify whether `gpui-kit` `image()` accepts absolute paths on local machine for `.evidences/<slug>/*.png` and handle remote machines gracefully (hide or show path when `machine` is remote).

## Open decisions

- Presentation layout | Default: in-view detail panel / modal overlay inside `genba-dashboard` with Escape/Close button.
- Merge confirmation | Default: two-click confirmation (`Merge PR` -> `Confirm merge?`) plus method selector (`squash`, `rebase`, `merge`).

## Out of scope

- Inline line-by-line PR review comments or GitHub review submission.
- Changes to `apps/genba` or `packages/forge`.

## Done when

- [ ] Delivered and blocked orders with a PR show a `Preview PR` button in `genba-dashboard`.
- [ ] PR Preview loads `genba pr view <slug> --json` and displays title, state, mergeable badge, CI checks, changed files list (`+add/-del`), scrollable diff, and local `.evidences/` image previews when present.
- [ ] PR Preview includes `Merge PR` (with method selector and two-click confirm calling `genba pr merge <slug> --method <m> --json`), `Rebase` (`genba rebase <slug> --json`), and `Open URL` actions.
- [ ] After a successful merge, the dashboard closes the preview and refreshes queue state.
- [ ] Any new mod file added under `mods/genba-dashboard/` is registered in `packages/herdr-genba-mod/src/mods.ts` with matching `.d.ts`.
- [ ] `bun run lint` passes
- [ ] `bun run check-types` passes
- [ ] `bun run format:check` passes
