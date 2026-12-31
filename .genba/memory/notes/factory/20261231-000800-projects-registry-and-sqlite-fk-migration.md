---
title: projects registry, project-scoped store, and SQLite FK rebuild migration
summary: Migration 0009_projects.sql rebuilds tables for project_id FKs matching schema.ts; orders key by (projectId, slug); DELETE /projects guards active jobs unless ?force=true
sources:
  - packages/contracts/src/projects.contract.ts
  - packages/factory/src/db/schema.ts
  - packages/factory/src/db/migrations/0009_projects.sql
  - packages/factory/src/adapters/sqlite/store.ts
  - packages/factory/src/adapters/hono/routes/events.route.ts
  - packages/factory/src/application/procedures/projects/create-project.procedure.ts
  - packages/factory/src/application/procedures/projects/remove-project.procedure.ts
  - packages/factory/src/application/procedures/orders/import-orders.procedure.ts
  - packages/factory/src/application/procedures/cells/claim-job.procedure.ts
  - packages/factory/src/application/procedures/cells/record-cell-event.procedure.ts
  - packages/factory/src/embedded.ts
  - packages/factory/src/start.ts
  - packages/factory/test/db/sqlite.test.ts
  - packages/factory-client/src/cli-client.ts
  - packages/factory-client/src/transport.ts
  - .genba/memory/decisions/20261230-235400-genba-add-projects-contract-store.md
paths:
  - packages/contracts/src/projects.contract.ts
  - packages/factory/src/db/**
  - packages/factory/src/adapters/sqlite/store.ts
  - packages/factory/src/adapters/hono/routes/projects.route.ts
  - packages/factory/src/adapters/hono/routes/events.route.ts
  - packages/factory/src/application/procedures/projects/**
  - packages/factory-client/src/**
verifiedAt: be262fa
---

# projects registry, project-scoped store, and SQLite FK rebuild migration

## SQLite FK migration pitfall

- Audit attempt 1 rejected `0009_projects.sql` for omitting `project_id` FK constraints declared in `schema.ts`.
- Fix: rebuild `orders`, `order_steps`, `jobs`, `incidents` via `__new_*` tables with explicit `REFERENCES projects(id) ON DELETE cascade`, copy rows with `'default'`, drop old tables, rename, recreate indexes.
- `packages/factory/test/db/sqlite.test.ts` verifies `PRAGMA foreign_key_check` is empty and `PRAGMA foreign_key_list(<table>)` includes `table: 'projects'`, `from: 'project_id'`, `on_delete: 'CASCADE'` on all four tables (both after migration from old schema and on fresh DB).

## Registry and scoping invariants

- `0009_projects.sql` seeds `projects` row `id = 'default'`, `name = 'default'`, `root_path = '__default__'`.
- `orders_slug_unique` replaced with composite `orders_project_slug_unique (project_id, slug)`. Parent lookups, `waitingOn`, descendant cancel, `sync-prs`, and `claim-job` key orders by `${projectId}:${slug}` instead of bare `slug`.
- `POST /api/v1/projects` returns `409` (`conflict`) on duplicate `id`, `name`, or `rootPath` inside one immediate transaction.
- `DELETE /api/v1/projects/:id` returns `409` (`invalid_state`) if `activeJobs(id)` non-empty unless `?force=true`; never deletes disk files.
- `orders/import` defaults omitted `projectId` to `DEFAULT_PROJECT_ID` (`'default'`) and returns `404` when project missing.
- `events.route.ts` filters SSE stream by optional `?projectId=`; `record-cell-event` resolves `projectId` via `findOrder(body.orderId)` when present.
- `createEmbeddedFactory` auto-registers `DEFAULT_PROJECT_ID` with `rootPath: '__embedded__'`; `startFactory` auto-registers `root` using `DEFAULT_PROJECT_ID` if free else `newId('proj')` with collision-safe name.
- `@repo/factory-client` transport adds `'DELETE'` method, exposes `projects.{list,get,create,delete}`, and forwards `projectId` query on `snapshot`, `stats`, `orders.list`, `incidents.list`, `events.stream`.

Related: [snapshot API and factory-client](./20261229-171350-snapshot-api-and-factory-client.md), [decision](../../decisions/20261230-235400-genba-add-projects-contract-store.md).
