---
scope: genba/cell
summary: Extract workspace and delivery adapter seams and order payloads
why: Allow genba-core to execute Lines over git-forge and non-git dir projects without coupling loop.ts or orders to git/forge
date: 2026-12-31
sources:
  - packages/contracts/src/orders.contract.ts
  - packages/contracts/src/jobs.contract.ts
  - packages/factory/src/db/schema.ts
  - packages/factory/src/db/migrations/0010_generic_order_payloads.sql
  - packages/cell/src/ports/workspace.port.ts
  - packages/cell/src/ports/delivery.port.ts
  - packages/cell/src/adapters/registry.ts
  - packages/cell/src/runtime/loop.ts
tags: [cell, factory, contracts, adapters]
---

- Add `externalRef`, `inputJson`, and discriminated `artifactJson` (`pr` | `dir` | `custom`) to `workOrderSchema`, `orders` table, and `importOrdersContract`.
- Rename `resetWorktree` to `resetWorkspace` in `orders` schema, migration `0010_generic_order_payloads.sql`, `schedule.ts`, `apply-decision.ts`, `settle-job.ts`, and `claim-job.procedure.ts`.
- Keep git-forge columns (`issueNumber`, `issueUrl`, `prUrl`, `prNumber`, `prOutcome`) mirrored for backward compatibility; populate `artifactJson` on delivery and sync outcomes on `syncPrs`.
- Add `WorkspaceAdapter` and `DeliveryAdapter` ports in `packages/cell/src/ports/` with `git-forge` and `dir` implementations in `packages/cell/src/adapters/`.
- Route `packages/cell/src/runtime/loop.ts` through exhaustive `adapterFor(project.adapter)` switch with zero direct `worktree.ts` or `station-deliver.ts` imports.
- Guard `station-inspection.ts` and `station-operator.ts` against git calls when `project.adapter !== 'git-forge'`.
- Add `gc order create --input <json>` and read `artifactJson` in `gc pr view|merge|checks|sync` with a clear non-`git-forge` project error guard.
