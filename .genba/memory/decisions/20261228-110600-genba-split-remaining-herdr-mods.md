---
scope: genba/herdr
summary: Split remaining herdr mods into layered TS modules and bundle all
why: Unify genba space parsing, probing, and rename planning into typed testable modules and bundle all 4 mods consistently into dist/<mod>/main.js
date: 2026-12-28
tags: [herdr, refactor, architecture, mods]
---

- Split `genba-auto-rename` into `configuration/`, `domain/`, `core/`, `presentation/`, and `__tests__/`
- Extract Genba space/agent/probe/tab-lock logic from `sheet-side-genba` and `sheet-tabs-genba` into typed `domain/` and `core/` modules sharing `src/shared/domain/genba-space.ts`
- Move upstream forked JS files under `src/modules/<mod>/upstream/` and bundle all 4 mods via `scripts/build-mods.ts` into `dist/<mod>/main.js`
- Update `src/mods.ts` to embed single bundled `main.js` per mod and add Vitest unit tests for rename planner, sidebar partitioning, agent matching, and genba probing
