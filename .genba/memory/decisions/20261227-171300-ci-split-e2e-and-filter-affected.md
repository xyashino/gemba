---
scope: ci
summary: Split e2e tests and filter CI and husky to affected packages
why: Keep default test, git hooks, and PR CI fast by excluding e2e suite and filtering to affected packages
date: 2026-12-27
---

- Move `apps/genba/src/__tests__/e2e.test.ts` to `apps/genba/src/__e2e__/e2e.test.ts`
- Exclude `src/__e2e__/**` in `apps/genba/vitest.config.ts` and add `apps/genba/vitest.e2e.config.ts` (`fileParallelism: false`)
- Add `test:e2e` scripts in `apps/genba/package.json` and root `package.json`
- Update `turbo.json`: drop own `build` from `test` (`dependsOn: ["^build"]`) and add `test:e2e` (`dependsOn: ["build"]`)
- Filter `.husky/pre-commit` (`...[HEAD]`), `.husky/pre-push` (`...[origin/main]`), and PR `pr-ci.yml` (`...[$BASE_SHA]`) to affected packages; keep full run on `push` to `main`
