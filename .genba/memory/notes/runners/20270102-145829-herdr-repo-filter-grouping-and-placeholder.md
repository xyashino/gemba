---
title: herdr repo filter grouping by remote URL and placeholder hiding
summary: Dashboard hides unused __default__ projects via visibleProjects and deduplicates Queue repo chips by normalized remote URL with projectId lookup
sources:
  - apps/gemba-herdr/src/modules/gemba-dashboard/domain/remote-url.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/domain/board.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/domain/targets.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/overall-view.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/queue-view.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/__tests__/board.test.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/__tests__/overall-view.test.ts
  - .genba/memory/decisions/20270102-145301-gemba-skip-default-project-group-repos.md
paths:
  - apps/gemba-herdr/src/modules/gemba-dashboard/**
verifiedAt: eba9eb4
---

# herdr repo filter grouping by remote URL and placeholder hiding

- `domain/remote-url.ts` exports `isPlaceholderProject`, `projectRemoteUrlOf`, and `visibleProjects` for reuse across `overall-view.ts`, `board.ts`, and `targets.ts`.
- `overall-view.ts` derives both `REPOS (N)` and the rendered repo list from `visibleProjects(session.projects, session.orders)`.
- `resolveLocalRepoCwd` in `domain/targets.ts` accepts optional `id` and skips both blank/`'__default__'` paths and `isPlaceholderProject` matches.
- `buildRepoIndex` in `domain/board.ts` skips unused placeholder projects and computes repo identity as `normalizeRemoteUrl(projectRemoteUrlOf(project)) ?? project.name.trim().toLowerCase()`, keeping the first seen trimmed `project.name` as the chip label so identical repos across machines collapse into one chip.
- `resolveOrderRepo` looks up `${order.machineId}:${order.projectId}`, then `order.projectId`, before falling back to `order.projectName ?? order.projectId` (mapped via `keyByName` when present).
- `filterBoardOrders` takes optional `machines` (defaults to `[]`). Callers like `queue-view.ts` must pass `machines` or cross-machine remote URL and `projectId` resolution will not apply.
- Related: [global Queue Kanban and promotion](./20270102-125639-herdr-global-queue-and-promotion.md), [placeholder project visibility](../factory/20270102-145829-placeholder-project-visibility.md), and [decision](../../decisions/20270102-145301-gemba-skip-default-project-group-repos.md).
