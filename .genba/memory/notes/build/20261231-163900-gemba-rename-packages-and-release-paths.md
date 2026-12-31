---
title: Gemba rename packages, release paths, and nitpick scope invariant
summary: Root is gemba, apps are apps/gemba-core and apps/gemba-herdr, release/install/update target xyashino/gemba, gc binary and GENBA_* envs stay unchanged, decisionLog scope regex keeps genba|gemba
sources:
  - package.json
  - turbo.json
  - .github/workflows/release.yml
  - apps/gemba-core/oxlint.config.ts
  - apps/gemba-core/src/cli/commands/update.ts
  - packages/cell/oxlint.config.ts
  - packages/factory/oxlint.config.ts
  - scripts/install.mjs
  - scripts/install-release.sh
  - scripts/install-release.ps1
  - .nitpick/config.ts
  - .nitpick/entry.md
paths:
  - package.json
  - turbo.json
  - .github/workflows/release.yml
  - apps/gemba-core/**
  - packages/cell/oxlint.config.ts
  - packages/factory/oxlint.config.ts
  - scripts/install*
  - .nitpick/**
verifiedAt: aac3c89
---

# Gemba rename packages, release paths, and nitpick scope invariant

Updates paths from [genba update release self-update](./20261228-105300-genba-release-self-update.md). See [ADR 20261231-163500-gemba-rename-app-packages-urls](../../decisions/20261231-163500-gemba-rename-app-packages-urls.md).

- Root `package.json` is `"name": "gemba"`; apps moved to `apps/gemba-core` (`@repo/gemba-core`) and `apps/gemba-herdr` (`@repo/gemba-herdr`, bin `gemba-herdr`).
- `turbo.json` uses `@repo/gemba-core#build` (`cache: false`) and `@repo/gemba-herdr#test` (`dependsOn: ["^build", "build"]`).
- Release/install/self-update target `xyashino/gemba` and `apps/gemba-core`:
  - `apps/gemba-core/src/cli/commands/update.ts`: `DEFAULT_RELEASE_API_URL`, `DEFAULT_RELEASE_PAGE_URL`, `ENTRY`, `BUILT_DIR`
  - `.github/workflows/release.yml`: `working-directory: apps/gemba-core` and `./apps/gemba-core/dist/${{ matrix.asset }}`
  - `scripts/install.mjs`: `DEFAULT_SOURCE` (`apps/gemba-core/dist`) and Windows `LOCALAPPDATA/gemba/bin`
  - `scripts/install-release.sh` and `scripts/install-release.ps1`: `RELEASES`/`$releases` URL and Windows `LOCALAPPDATA/gemba`
- Runtime contracts stay unchanged: `gc` binary and `gc-*` release asset names, `.genba/`, `.genba-local/`, `~/.local/{share,state,config}/gc`, `genba:*` forge labels, and `GENBA_*` env vars/defines (`GENBA_REPO`, `GENBA_RELEASE_API_URL`, `GENBA_VERSION`, etc.).
- Oxlint import walls across `apps/gemba-core/oxlint.config.ts`, `packages/cell/oxlint.config.ts`, and `packages/factory/oxlint.config.ts` forbid `@repo/gemba-core` / `@repo/gemba-herdr` accordingly.
- Pitfall: `.nitpick/config.ts` keeps both `genba` and `gemba` in `decisionLog` scopes regex (`genba|gemba`). Dropping `genba` breaks `bun run nitpick:check` on historical `.genba/memory/decisions/*-genba-*.md` files.
- Skills renamed to `.nitpick/skills/release-gemba` and `.nitpick/skills/setup-gemba`; always edit `.nitpick/` and run `bun run nitpick:sync`.
