---
scope: genba/cli
summary: Extract herdr auto-rename mod out of inline template literals
why: Real mod files under builtin/herdr-mods are editable, checkable by herdr-app, and match existing text-asset bundling
date: 2026-12-27
sources:
  - apps/genba/src/builtin/herdr-mods/genba-auto-rename/mod.json
  - apps/genba/src/builtin/herdr-mods/genba-auto-rename/main.js
  - apps/genba/src/cli/commands/herdr.ts
  - apps/genba/vitest.config.ts
tags: [herdr, cli, mod, refactor]
---

- Move `genba-auto-rename` `mod.json` and `main.js` into `apps/genba/src/builtin/herdr-mods/genba-auto-rename/`
- Add `main.d.ts` sibling so `tsc --noEmit` types the `with { type: 'text' }` JS asset import as `string`
- Replace inline `MOD_JSON` and `MOD_MAIN_JS` template literals in `apps/genba/src/cli/commands/herdr.ts` with JSON and text asset imports
- Extend `textAssetPlugin` in `apps/genba/vitest.config.ts` to treat `/herdr-mods/*.js` as text assets under Vitest
