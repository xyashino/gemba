---
scope: genba
summary: Add genba memory consolidate command and consolidator role
why: Compile append-only notes and decisions into knowledge via one writer off base
date: 2026-12-27
sources:
  - apps/genba/src/standalone/memory-consolidate.ts
  - apps/genba/src/builtin/lines/memory-consolidate.yml
  - packages/cell/src/builtin/roles/builtin/consolidator/ROLE.md
  - packages/cell/src/domain/memory.ts
  - packages/cell/src/runtime/station-deliver.ts
tags: [memory, cli, kaizen]
---

- Add `genba memory consolidate [--line <name>] [--base <ref>] [--dry-run] [--no-pr] [--json]`
  - Runs single-writer `consolidator` role off `baseRef` to update `knowledge/` and open one `docs(memory)` PR
  - Skips `hc` and git mutation on `--dry-run` or when `up-to-date`
  - Uses `--no-pr` with `skipOrderRemoval: true` and `skipMemoryAutoUpdate: true`
- Thread `skipMemoryAutoUpdate?: boolean` through `RunOptions`, `CellDeps`, and `JobContext`
  - `runDeliverStation` skips `runMemoryAutoUpdate` while keeping PR publishing when `deliver.to === 'new-pr'`
- Add `consolidator` built-in role, `memory-consolidate` built-in line, and `DEFAULT_OPERATORS.consolidator`
  - Operator fallback resolves `consolidator`, then `kaizen`, then `DEFAULT_OPERATORS.consolidator`
  - `guard-validator.ts` rewrites `consolidator` allowPaths prefix when `manifest.memory.dir` is custom
- Export `consolidationPlanOf` from `@repo/cell/domain/memory` and `@repo/cell/probes`
- Append `(run \`genba memory consolidate\`)` hint to stale `verifiedAt` warning in `genba doctor`
