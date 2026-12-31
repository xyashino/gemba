---
title: Workspace/Delivery adapters and generic order payloads
summary: Cell dispatches git-forge and dir projects via exhaustive adapterFor switch; orders persist externalRef, inputJson, artifactJson, and resetWorkspace
paths:
  - packages/contracts/src/orders.contract.ts
  - packages/contracts/src/jobs.contract.ts
  - packages/factory/src/db/schema.ts
  - packages/factory/src/db/migrations/0010_generic_order_payloads.sql
  - packages/factory/src/application/services/orders/apply-decision.ts
  - packages/factory/src/application/procedures/orders/sync-prs.procedure.ts
  - packages/cell/src/ports/workspace.port.ts
  - packages/cell/src/ports/delivery.port.ts
  - packages/cell/src/adapters/registry.ts
  - packages/cell/src/adapters/git-forge/index.ts
  - packages/cell/src/adapters/dir/index.ts
  - packages/cell/src/runtime/loop.ts
  - packages/cell/src/runtime/station-inspection.ts
  - packages/cell/src/runtime/station-operator.ts
  - apps/genba-core/src/cli/commands/orders.ts
  - apps/genba-core/src/cli/commands/pr.ts
  - apps/genba-core/src/cli/commands/checks.ts
  - apps/genba-core/src/cli/commands/sync.ts
sources:
  - packages/contracts/src/orders.contract.ts
  - packages/contracts/src/jobs.contract.ts
  - packages/factory/src/db/schema.ts
  - packages/factory/src/db/migrations/0010_generic_order_payloads.sql
  - packages/factory/src/application/services/orders/apply-decision.ts
  - packages/factory/src/application/procedures/orders/sync-prs.procedure.ts
  - packages/cell/src/ports/workspace.port.ts
  - packages/cell/src/ports/delivery.port.ts
  - packages/cell/src/adapters/registry.ts
  - packages/cell/src/adapters/git-forge/index.ts
  - packages/cell/src/adapters/dir/index.ts
  - packages/cell/src/runtime/loop.ts
  - packages/cell/src/runtime/station-inspection.ts
  - packages/cell/src/runtime/station-operator.ts
  - apps/genba-core/src/cli/commands/orders.ts
  - apps/genba-core/src/cli/commands/pr.ts
  - apps/genba-core/src/cli/commands/checks.ts
  - apps/genba-core/src/cli/commands/sync.ts
  - .genba/memory/decisions/20261231-011800-genba-extract-workspace-delivery-adapters.md
verifiedAt: b0b1f47
---

# Workspace/Delivery adapters and generic order payloads

- `adapterFor(project.adapter)` in `packages/cell/src/adapters/registry.ts` uses an exhaustive switch (`git-forge` | `dir`) returning `{ workspace: WorkspaceAdapter, delivery: DeliveryAdapter }`.
- `loop.ts` has zero direct imports of `worktree.ts` or `station-deliver.ts`; `hookFailure` triggers `prepared.cleanup?.()` and returns `{ outcome: { kind: 'env_error', detail } }`, and `finally` always invokes `prepared.cleanup?.()`.
- `dir` adapter uses `job.repoRoot` as `cwd` (`baseSha: 'dir'`), deletes `.cell/orders/<slug>` on `reset`, delivers `{ kind: 'dir', path, summary }`, escalates locally without forge calls, and omits `syncStatus`.
- `station-inspection.ts` and `station-operator.ts` guard git calls behind `project.adapter === 'git-forge'` so `dir` orders execute with zero git/forge calls.
- Migration `0010_generic_order_payloads.sql` adds `external_ref`, `input_json`, `artifact_json`, and renames `reset_worktree` to `reset_workspace`.
- `orderArtifactSchema` is a discriminated union (`pr` | `dir` | `custom`). `apply-decision.ts` mirrors legacy `prUrl`/`prNumber`/`prOutcome` with `artifactJson`; `sync-prs.procedure.ts` updates `artifactJson.outcome` when `kind === 'pr'`.
- CLI: `gc order create --input <json>` requires `--import` and a JSON object (`orderInputJsonSchema`). `gc pr view|merge` rejects non-`git-forge` projects via `requireGitForgeProject`; `gc pr|checks|sync` prefer `artifactJson` PR fields over legacy columns.
- Related: [global Cell pool](./20261231-011300-global-cell-pool-scheduler.md), [projects registry](./20261231-000800-projects-registry-and-sqlite-fk-migration.md), [architecture](../../knowledge/architecture.md), [boundaries](../../knowledge/boundaries.md).
