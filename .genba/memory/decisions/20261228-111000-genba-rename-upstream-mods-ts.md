---
scope: genba/herdr
summary: Convert remaining upstream mod sources to TypeScript
why: Keep all source files in packages/herdr-genba-mod as .ts compiled to dist/<mod>/main.js with zero .js source files left
date: 2026-12-28
tags: [herdr, typescript, refactor]
---

- Rename `src/modules/sheet-side-genba/upstream/*.js` and `src/modules/sheet-tabs-genba/upstream/main.js` to `.ts` and update internal imports and `scripts/build-mods.ts` entrypoints
- Exclude vendored `src/modules/*/upstream/**` from `packages/herdr-genba-mod/tsconfig.json` while keeping all Genba-authored modules strictly type-checked
