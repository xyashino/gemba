---
title: Project PATCH endpoint and remoteUrl auto-detection/backfill
summary: PATCH /api/v1/projects/:id updates configJson without DB migration; gemba-core detects and backfills git remoteUrl on add, ls, and server start
sources:
  - packages/contracts/src/projects.contract.ts
  - packages/factory/src/adapters/hono/routes/projects.route.ts
  - packages/factory/src/adapters/sqlite/store.ts
  - packages/factory/src/application/ports/store.port.ts
  - packages/factory/src/application/procedures/projects/update-project.procedure.ts
  - packages/factory-client/src/cli-client.ts
  - packages/factory-client/src/transport.ts
  - apps/gemba-core/src/cli/commands/projects.ts
  - apps/gemba-core/src/cli/commands/server.ts
paths:
  - packages/contracts/src/projects.contract.ts
  - packages/factory/src/adapters/hono/routes/projects.route.ts
  - packages/factory/src/application/procedures/projects/**
  - packages/factory-client/src/**
  - apps/gemba-core/src/cli/commands/projects.ts
  - apps/gemba-core/src/cli/commands/server.ts
verifiedAt: 23efc07
---

# Project PATCH endpoint and remoteUrl auto-detection/backfill

## API and client contract

- `PATCH /api/v1/projects/:id` (`updateProjectContract`, `updateProjectProcedure`) updates `configJson` and `updatedAt` in a transaction without a DB migration; omits update if `body.configJson === undefined`; returns `404` (`not_found`) when missing.
- `packages/factory-client/src/transport.ts` adds `'PATCH'` to `HttpMethod`; `cli-client.ts` exposes `client.projects.update(id, body)`.

## Detection and backfill invariants

- Git remote detection lives only in `apps/gemba-core` via `deps.git.remoteUrl(rootPath)`; `packages/factory` stays free of `@repo/forge` and git calls.
- `backfillProjectRemoteUrls` runs on `gc server start` and `gc project ls`. It skips `adapter !== 'git-forge'`, placeholder `{ id: DEFAULT_PROJECT_ID, rootPath: '__default__' }`, existing non-empty `configJson.remoteUrl`, and failing/missing paths.
- Merging preserves existing `configJson` keys (`{ ...configJson, remoteUrl }`).
- Re-running `gc project add` on an existing `git-forge` path catches `409`, finds the matching project, and persists `configJson.remoteUrl` only if missing; otherwise rethrows the `409`.
- `adapter: 'dir'` skips git detection; missing `origin` registers normally with `configJson: null`.

Related: [projects registry and SQLite FK migration](./20261231-000800-projects-registry-and-sqlite-fk-migration.md), [decision](../../decisions/20270102-144323-gemba-add-project-remote-url-detection.md).
