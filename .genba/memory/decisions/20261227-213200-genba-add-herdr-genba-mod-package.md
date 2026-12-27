---
scope: genba/cli
summary: Move herdr mods into @repo/herdr-genba-mod package with --sidebar
why: Dedicated workspace package keeps real mod files clean and ships optional grouped sidebar UI without inline strings
date: 2026-12-27
supersedes: 20261227-211930-genba-extract-herdr-mod-assets
tags: [herdr, cli, mod, ui]
---

- Add `@repo/herdr-genba-mod` workspace package holding real mod files for `genba-auto-rename` and `sheet-side-genba`
- Export `AUTO_RENAME_MOD_FILES` and `SIDEBAR_MOD_FILES` via `src/mods.ts` using Bun JSON/text imports with sibling `.d.ts` files
- Ship `sheet-side-genba` with collapsible `genba` grouping and `現場` stamp badge for spaces and agents views, keeping raw cell IDs
- Add opt-in `--sidebar` flag to `genba herdr install-mod` to install `sheet-side-genba` and switch `sheet-side` layout slots
- Extend `textAssetPlugin` in `apps/genba/vitest.config.ts` to treat `/herdr-genba-mod/mods/*.js` as text assets under Vitest
