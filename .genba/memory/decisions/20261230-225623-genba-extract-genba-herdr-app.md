---
scope: genba
summary: Extract Herdr mods and install-mod into standalone apps/genba-herdr
why: Keep apps/genba core binary headless with zero UI mod assets and isolate Herdr integration
date: 2026-12-30
sources:
  - apps/genba-herdr/package.json
  - apps/genba/package.json
  - apps/genba/oxlint.config.ts
  - apps/genba-herdr/oxlint.config.ts
  - turbo.json
---

- Move `packages/herdr-genba-mod` to `apps/genba-herdr` renamed `@repo/genba-herdr`
- Move `runHerdrInstallMod` and tests from `apps/genba` into `apps/genba-herdr/src/cli/install-mod.ts` and `apps/genba-herdr/src/__tests__/install-mod.test.ts`
- Add `apps/genba-herdr/src/bin.ts` and `apps/genba-herdr/src/cli/main.ts` exposing `install-mod [--home <dir>] [--layout <name>] [--sidebar] [--dry-run] [--json]`
- Remove `@repo/herdr-genba-mod` dependency, `herdr install-mod` command, `USAGE` entry, and `herdr-genba-mod` Vitest textAssetPlugin rule from `apps/genba`
- Enforce import walls via `no-restricted-imports`: `apps/genba` forbids `@repo/genba-herdr`, `apps/genba-herdr` forbids `@repo/genba`, `@repo/factory`, and `@repo/cell`
- Remove `--filter=@repo/herdr-genba-mod` build step from `.github/workflows/release.yml`
- Add `@repo/genba-herdr#test` dependency on `build` in `turbo.json` so built mod bundles exist before tests run
