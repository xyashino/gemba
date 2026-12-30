---
title: genba update release self-update
summary: genba update checks and installs GitHub Releases when sourceDir is null, verifies SHA256SUMS, and swaps Windows binaries via .old backup
sources:
  - apps/genba-core/src/cli/commands/update.ts
  - apps/genba-core/src/cli/commands-registry.ts
  - apps/genba-core/src/cli/context.ts
  - apps/genba-core/src/__tests__/update.test.ts
paths:
  - apps/genba-core/src/cli/commands/update.ts
  - apps/genba-core/src/cli/commands-registry.ts
  - apps/genba-core/src/cli/context.ts
verifiedAt: 1e31fb7
---

- `genba update --check [--json]` queries `GENBA_RELEASE_API_URL` (default `https://api.github.com/repos/xyashino/genba/releases/latest`) and outputs `{ current, latest, updateAvailable, url }`.
- Release self-update runs when `repo === undefined && deps.sourceDir === null` (release builds set `GENBA_SOURCE_DIR=""`). Passing `--repo` / `GENBA_REPO` or having `sourceDir !== null` keeps local git checkout update flow.
- `CliDeps.fetch` lets tests inject a mock fetcher without stubbing global `fetch`.
- `ASSET_BY_TARGET` maps `linux-x64`, `linux-arm64`, `darwin-arm64`, `darwin-x64`, and `win32-x64` (`genba-windows-x64.exe`); other targets throw `CliError`.
- Downloads binary asset and `SHA256SUMS` into `mkdtemp` dir, verifies SHA-256 hex before replacing `deps.binaryPath`, and removes temp dir in `finally`.
- Windows binary replace moves existing target to `<target>.old` before renaming `<target>.new`, restores `.old` if rename fails, and best-effort deletes `.old`.
- Both checkout and release update paths share `reloadDaemon` with existing `--force` and `--no-restart` semantics.
- Related: [Architecture and Tooling](../../knowledge/architecture.md), [ADR 20261228-104520-genba-add-release-self-update](../../decisions/20261228-104520-genba-add-release-self-update.md).
