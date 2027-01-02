---
title: Hide unused __default__ placeholder project in factory responses
summary: isPlaceholderProject and visibleProjects omit id=default/rootPath=__default__ from projects, snapshot, and health.projectsCount only when zero orders reference it
sources:
  - packages/factory/src/domain/projects.ts
  - packages/factory/src/application/procedures/factory/health.procedure.ts
  - packages/factory/src/application/procedures/factory/snapshot.procedure.ts
  - packages/factory/src/application/procedures/projects/list-projects.procedure.ts
  - packages/factory/src/domain/__tests__/projects.test.ts
  - packages/factory/test/blackbox/projects.test.ts
  - .genba/memory/decisions/20270102-145301-gemba-skip-default-project-group-repos.md
paths:
  - packages/factory/src/domain/projects.ts
  - packages/factory/src/application/procedures/factory/health.procedure.ts
  - packages/factory/src/application/procedures/factory/snapshot.procedure.ts
  - packages/factory/src/application/procedures/projects/list-projects.procedure.ts
verifiedAt: eba9eb4
---

# Hide unused `__default__` placeholder project in factory responses

- Keep the `0009_projects.sql` seed row (`id = 'default'`, `root_path = '__default__'`) immutable so legacy FK constraints stay intact.
- `isPlaceholderProject` in `packages/factory/src/domain/projects.ts` matches `project.id === 'default' && project.rootPath.trim() === '__default__'`.
- `visibleProjects(projects, orders)` hides the placeholder only when no order in `orders` references `project.id`.
- `healthProcedure`, `listProjectsProcedure`, and `snapshotProcedure` guard `ctx.store.listOrders('default')` behind `projects.some(isPlaceholderProject)`.
- In `snapshotProcedure`, when `query.projectId` is omitted or `'default'`, `visibleProjects` reuses `allOrders`; for other `projectId` filters it queries `ctx.store.listOrders('default')` so `projects` and `health.projectsCount` stay consistent.
- Related: [projects registry and SQLite FK migration](./20261231-000800-projects-registry-and-sqlite-fk-migration.md), [health and snapshot version and projects](./20270102-122945-health-snapshot-version-and-projects.md), and [decision](../../decisions/20270102-145301-gemba-skip-default-project-group-repos.md).
