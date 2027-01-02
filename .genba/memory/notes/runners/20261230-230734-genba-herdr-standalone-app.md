---
title: Standalone apps/genba-herdr app, installer CLI, and build-before-test invariant
summary: genba-herdr install-mod replaces removed genba herdr install-mod; @repo/genba-herdr#test requires build first for textAssetPlugin JS bundles; mutual Oxlint import walls isolate core
sources:
  - apps/gemba-herdr/package.json
  - apps/gemba-herdr/src/bin.ts
  - apps/gemba-herdr/src/cli/main.ts
  - apps/gemba-herdr/src/cli/install-mod.ts
  - apps/gemba-herdr/vitest.config.ts
  - apps/gemba-herdr/oxlint.config.ts
  - apps/gemba-core/oxlint.config.ts
  - apps/gemba-core/vitest.config.ts
  - turbo.json
  - .github/workflows/release.yml
paths:
  - apps/gemba-herdr/**
  - apps/gemba-core/oxlint.config.ts
  - apps/gemba-core/vitest.config.ts
  - turbo.json
verifiedAt: bc1b0be
---

# Standalone apps/genba-herdr

Supersedes the CLI entrypoint described in [herdr-app auto-rename mod installer](./20261227-211200-herdr-auto-rename-mod.md). See [decision](../../decisions/20261230-225623-genba-extract-genba-herdr-app.md).

- `@repo/genba-herdr` (`apps/genba-herdr`) owns all Herdr mods and the `genba-herdr` bin (`src/bin.ts` -> `src/cli/main.ts`).
- Command is `genba-herdr install-mod [--home <dir>] [--layout <name>] [--sidebar] [--dry-run] [--json]` (script: `install-mod`).
- `apps/genba` has no `herdr install-mod` command or shim and no `@repo/herdr-genba-mod` / `@repo/genba-herdr` dependency.
- `turbo.json` sets `"@repo/genba-herdr#test": { "dependsOn": ["^build", "build"] }` because `apps/genba-herdr/vitest.config.ts` loads `.svg` and `/\/genba-herdr\/(mods|dist)\/.*\.js$/` via `textAssetPlugin`. Run `build` before running vitest directly.
- `apps/genba-core/vitest.config.ts` no longer matches `herdr-genba-mod` JS assets.
- Mutual Oxlint walls: `apps/genba` forbids `@repo/genba-herdr`; `apps/genba-herdr` forbids `@repo/genba`, `@repo/factory`, and `@repo/cell`.
- `.github/workflows/release.yml` no longer runs `--filter=@repo/herdr-genba-mod` build before compiling `genba`.
