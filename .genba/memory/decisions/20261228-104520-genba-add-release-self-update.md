---
scope: genba
summary: Add GitHub Release self-update and --check to genba update
why: Allow binary-installed users without a local git checkout to check for and install verified releases
date: 2026-12-28
sources:
  - apps/genba/src/cli/commands/update.ts
  - apps/genba/src/cli/commands-registry.ts
  - apps/genba/src/cli/context.ts
  - apps/genba/src/__tests__/update.test.ts
tags: [cli, update, releases]
---

- Added `--check` and `--json` flags to `genba update` reporting `{ current, latest, updateAvailable, url }`.
- Overridable release API URL via `GENBA_RELEASE_API_URL` and injectable `fetch` in `CliDeps` for deterministic testing.
- When `deps.sourceDir === null` and no `--repo`/`GENBA_REPO` is passed, `genba update` downloads the platform asset and `SHA256SUMS` from GitHub Releases into a temp directory.
- Verifies SHA-256 checksum before touching `deps.binaryPath` and refuses installation on mismatch or missing checksum.
- Replaces the binary atomically, using a `.old` backup rename dance on Windows to handle locked executables.
- Preserves existing local git checkout update behavior when `deps.sourceDir !== null` or `--repo`/`GENBA_REPO` is provided.
- Reuses existing idle daemon reload logic with `--force` and `--no-restart` semantics.
