---
scope: genba/cli
summary: Add genba herdr install-mod command for auto-rename mod
why: Remote hc spaces and tabs stay unnamed in herdr-app without a local mod reading terminal labels
date: 2026-12-27
sources:
  - apps/genba/src/cli/commands/herdr.ts
  - apps/genba/src/cli/commands-registry.ts
  - apps/genba/src/__tests__/herdr-install-mod.test.ts
tags: [herdr, cli, mod]
---

- Add `genba herdr install-mod [--home <dir>] [--layout <name>] [--dry-run] [--json]`
- Embed `mod.json` and `main.js` as constants in `apps/genba/src/cli/commands/herdr.ts` so `bun build --compile` includes them
- Resolve target home from `--home`, then `HERDR_APP_HOME`, then `~/.config/herdr-app`; exit non-zero when missing
- Append 0px `genba-auto-rename` block to `layouts/<layout>.json` only if no node matches its id or mod name recursively
- Run `herdr-app check <modDir>` best-effort after writes and skip during `--dry-run`
- Mod guards side effects with `checking()`, polls every 2000ms, filters `genba=true`, prefers `herdr.space`/`herdr.tab` over `genba_workspace`/`genba_tab`, and skips already-named entities
