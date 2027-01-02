---
scope: gemba
summary: Auto-detect and backfill git remoteUrl in project configJson
why: Enable zero-config cross-machine matching while keeping factory free of git and forge imports
date: 2027-01-02
sources:
  - packages/contracts/src/projects.contract.ts
  - packages/factory/src/adapters/hono/routes/projects.route.ts
  - apps/gemba-core/src/cli/commands/projects.ts
  - apps/gemba-core/src/cli/commands/server.ts
tags: [projects, remote-url, factory, cli]
---

- Added `PATCH /api/v1/projects/:id` (`updateProjectContract`, `updateProjectProcedure`, `store.updateProject`, `client.projects.update`) to update `configJson` without a DB migration.
- Added safe `deps.git.remoteUrl` detection in `apps/gemba-core` only; `packages/factory` stays free of `@repo/forge` and git calls.
- `gc project add` stores `configJson.remoteUrl` for `adapter: 'git-forge'`, skips `dir` adapter, and stays non-fatal if `origin` is missing.
- Re-running `gc project add` on an existing `git-forge` path with missing `remoteUrl` merges and persists it while preserving existing `configJson` keys.
- `gc server start` and `gc project ls` run non-fatal backfill for `git-forge` projects missing `configJson.remoteUrl`, skipping `__default__` placeholder and failing paths.
