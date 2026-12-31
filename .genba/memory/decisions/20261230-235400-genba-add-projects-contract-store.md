---
scope: genba/factory
summary: Add projects registry contract and project-scoped SQLite store
why: Enable one host factory daemon to manage multiple projects in a single SQLite database
date: 2026-12-30
sources:
  - packages/contracts/src/projects.contract.ts
  - packages/factory/src/db/schema.ts
  - packages/factory/src/db/migrations/0009_projects.sql
  - packages/factory/src/adapters/sqlite/store.ts
  - packages/factory-client/src/cli-client.ts
tags: [factory, projects, sqlite, contracts]
---

- Added `projects.contract.ts` with `PROJECT_ADAPTERS` (`git-forge`, `dir`), `DEFAULT_PROJECT_ID`, project schemas, and CRUD contracts
- Added `projectId` to order, step, job, incident, stats, snapshot, and event contracts with backward-compatible defaults
- Added `projects` table and migration `0009_projects.sql` seeding `default` project with `root_path = '__default__'`
- Replaced global `orders_slug_unique` index with composite unique `(project_id, slug)` and added `project_id` FK and indexes on orders, steps, jobs, and incidents
- Extended `StorePort` and SQLite store with project CRUD and optional `projectId` filtering on queries
- Added `/api/v1/projects` routes with `409` on duplicate name/rootPath/id and active-job delete guard bypassed only by `?force=true`
- Scoped order DAG, parent lookup, descendant cancel, PR sync, claim-job ranking, stats, snapshot, and SSE `/events` filtering by `projectId`
- Updated `createEmbeddedFactory` and `startFactory` to auto-register their default/repoRoot project for single-repo compatibility
- Extended `@repo/factory-client` with `projects.*`, `DELETE` transport support, and `projectId` query forwarding
