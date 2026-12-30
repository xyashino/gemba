---
title: Memory consolidate command and consolidator guards
summary: Standalone memory consolidate compiles notes/decisions into knowledge using consolidator role and skips nested kaizen
paths:
  - apps/genba-core/src/standalone/memory-consolidate.ts
  - apps/genba-core/src/standalone/main.ts
  - apps/genba-core/src/builtin/lines/memory-consolidate.yml
  - apps/genba-core/src/cli/commands-registry.ts
  - apps/genba-core/src/cli/services/doctor-probes.ts
  - packages/cell/src/builtin/roles/builtin/consolidator/ROLE.md
  - packages/cell/src/domain/memory.ts
  - packages/cell/src/probes.ts
  - packages/cell/src/runtime/context.ts
  - packages/cell/src/runtime/deps.ts
  - packages/cell/src/runtime/guard-validator.ts
  - packages/cell/src/runtime/station-deliver.ts
  - packages/line/src/manifest.ts
sources:
  - apps/genba-core/src/standalone/memory-consolidate.ts
  - apps/genba-core/src/standalone/main.ts
  - apps/genba-core/src/builtin/lines/memory-consolidate.yml
  - apps/genba-core/src/cli/commands-registry.ts
  - apps/genba-core/src/cli/services/doctor-probes.ts
  - packages/cell/src/builtin/roles/builtin/consolidator/ROLE.md
  - packages/cell/src/domain/memory.ts
  - packages/cell/src/probes.ts
  - packages/cell/src/runtime/guard-validator.ts
  - packages/cell/src/runtime/station-deliver.ts
  - packages/line/src/manifest.ts
  - .genba/memory/decisions/20261228-110500-genba-add-memory-consolidate.md
verifiedAt: c3a99d0
---

# Memory consolidate command and consolidator guards

See [Memory and Kaizen](../../knowledge/memory-and-kaizen.md) and [append-only kaizen](./20261227-155000-kaizen-append-only.md).

- `genba memory consolidate [--line <name>] [--base <ref>] [--dry-run] [--no-pr] [--json]` runs a single-writer `consolidator` line off `baseRef` with `skipOrderRemoval: true` and `skipMemoryAutoUpdate: true`.
- Fails with `CliError` when `manifest.memory.enabled` is `false`; exits `0` without calling `hc` on `--dry-run` or `up-to-date`; fails fast via `herdrCheck` before launching when consolidation is needed.
- Operator resolution order: `manifest.operators.consolidator`, then `manifest.operators.kaizen` (overriding `profile: 'consolidator'`), then `DEFAULT_OPERATORS.consolidator`.
- `consolidationPlanOf` (`@repo/cell/probes`) marks `knowledge/` pages stale when `verifiedAt` is missing, non-hex (`COMMIT_ID`), not an ancestor of `baseRef`, or has non-empty `git diff --stat <verifiedAt>..<baseRef> -- <paths>`. It collects `notes/` and `decisions/` changed (`--diff-filter=AM`) since the oldest valid ancestor `verifiedAt` (or all if none exist), plus `memoryProblemsOf` findings.
- `skipMemoryAutoUpdate` is threaded through `RunOptions`, `CellDeps`, and `CellWiring`. In `station-deliver.ts`, `publishesPr` stays separate from `updatesMemory`, so PRs still publish when `kaizen` is skipped.
- `guard-validator.ts` (`consolidatorRoleFor`) overrides `consolidator` guards at runtime to `allowPaths: [<memory.dir>/**]` and appends `<decisionsDir>/**` to `forbidPaths` so custom `memory.dir` works while `decisions/` stays immutable.
- `doctor-probes.ts` appends `(run \`genba memory consolidate\`)` to the stale `verifiedAt` warning.
