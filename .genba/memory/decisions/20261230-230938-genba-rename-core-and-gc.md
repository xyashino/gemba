---
scope: genba
summary: Rename apps/genba to apps/genba-core and CLI binary to gc
why: Match herdr-core to hc naming split with clean break and no shim
date: 2026-12-30
sources:
  - apps/genba-core/package.json
  - turbo.json
  - .github/workflows/release.yml
  - scripts/install-release.sh
  - scripts/install-release.ps1
  - scripts/install.mjs
  - apps/genba-core/src/cli/commands/update.ts
  - apps/genba-core/src/cli/services/tunnel-manager.ts
tags: [rename, cli, packaging]
---

- Moved `apps/genba` (`@repo/genba`) to `apps/genba-core` (`@repo/genba-core`) with no compatibility shim.
- Renamed compiled CLI binary and bin entry to `gc` (`dist/gc`, `bin.gc`).
- Updated `turbo.json` to keep `@repo/genba-core#build` uncached (`cache: false`).
- Updated `.github/workflows/release.yml` and install scripts to build, smoke-test, verify, and install `gc` assets.
- Updated CLI usage, errors, `update.ts`, `tunnel-manager.ts` (`gc __endpoint --json`), and cell `gc operator` messages.
- Updated Oxlint walls in `apps/genba-herdr`, `packages/cell`, and `packages/factory` to block `@repo/genba-core`.
- Documented Windows PowerShell `gc` alias (`Get-Content`) caveat in README, docs, and architecture memory.
- Kept `.genba/` repo config directory, `genba:order` / `genba:andon` labels, daemon topology, and SQLite schema unchanged.
