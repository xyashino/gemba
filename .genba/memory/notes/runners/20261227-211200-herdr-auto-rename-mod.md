---
title: herdr-app auto-rename mod installer
summary: genba herdr install-mod installs a local 0px mod to rename remote hc spaces and tabs
paths:
  - apps/gemba-herdr/src/cli/install-mod.ts
  - apps/gemba-core/src/cli/commands-registry.ts
  - apps/gemba-herdr/src/__tests__/install-mod.test.ts
  - turbo.json
sources:
  - apps/gemba-herdr/src/cli/install-mod.ts
  - apps/gemba-core/src/cli/commands-registry.ts
  - apps/gemba-herdr/src/__tests__/install-mod.test.ts
  - turbo.json
  - .genba/memory/decisions/20261227-210900-genba-add-herdr-install-mod.md
verifiedAt: 48b25af
---

# herdr-app auto-rename mod installer

Complements best-effort local CLI renames in [herdr-app unnamed auto-adopted spaces and tabs](./herdr-app-space-tab-rename.md). On remote `hc` machines without a connected `herdr-app` window, spaces and tabs stay unnamed until a local mod reads terminal labels.

In `apps/genba-herdr/src/cli/install-mod.ts`:

- `genba herdr install-mod [--home <dir>] [--layout <name>] [--dry-run] [--json]` resolves app home in order: `--home`, `HERDR_APP_HOME` (declared in `turbo.json` `globalEnv`), then `~/.config/herdr-app`. Missing home exits non-zero.
- `mod.json` and `main.js` live as embedded string constants so `bun build --compile` bundles them inside the single binary.
- Layout edit targets `<appHome>/layouts/<layout>.json` (default `main`) and rejects names containing `/`, `\`, `.`, or `..`. Appends `{ id: 'genba-auto-rename', type: 'block', size: { px: 0 }, content: { mod: 'genba-auto-rename' } }` only if no node matches that `id` or `content.mod` recursively.
- Generated mod guards side effects with `checking()`, polls every `2000ms` via `cx.timer.every`, filters `genba=true` terminals, prefers `herdr.space`/`herdr.tab` over `genba_workspace`/`genba_tab`, skips already-named entities, and drops failed keys so transient `run()` errors retry.
- `herdr-app check <modDir>` runs best-effort after writes, skips on `--dry-run`, and reports `unavailable` (without failing install) when `herdr-app` throws or exits `127`.
