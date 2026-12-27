---
scope: genba/herdr
summary: Install herdr-app mods into persistent genba layout instead of main
why: herdr-app resets shipped layouts like main.json on restart, causing installed genba mods to disappear
date: 2026-12-27
tags: [herdr, layout, persistence]
---

- Update `apps/genba/src/cli/commands/herdr.ts`
  - Default `genba herdr install-mod` to personal layout `layouts/genba.json` (seeded from `main.json` with `title: "Genba"`) instead of editing shipped `main.json`
  - Set `layout: "genba"` in `shared.json` so `herdr-app` keeps the layout active across restarts
- Update `apps/genba/src/__tests__/herdr-install-mod.test.ts` to verify `genba.json` creation and `shared.json` update
