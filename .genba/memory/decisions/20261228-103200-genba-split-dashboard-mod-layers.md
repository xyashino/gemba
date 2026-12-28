---
scope: genba/dashboard
summary: Split genba-dashboard into layered TypeScript modules
why: Replace the 2,743-line untyped JS monolith with strict layered modules (configuration, domain, integration, core, presentation) matching gon-stack architecture and add unit tests
date: 2026-12-28
tags: [herdr, dashboard, refactor, architecture]
---

- Split `packages/herdr-genba-mod/mods/genba-dashboard/main.js` and `pr-preview.js` into `src/shared/` and `src/modules/genba-dashboard/{configuration,domain,integration,core,presentation}/`
- Add `packages/herdr-genba-mod/scripts/build-mods.ts` to bundle `genba-dashboard` to ESM `dist/genba-dashboard/main.js` with `gpui-kit`, `gpui-base`, and `herdr` externals
- Update `packages/herdr-genba-mod/src/mods.ts`, `apps/genba/vitest.config.ts`, and `.github/workflows/release.yml` to build and embed `dist/genba-dashboard/main.js`
- Add Vitest unit tests covering formatters, mappers, and facade state/recovery flows
