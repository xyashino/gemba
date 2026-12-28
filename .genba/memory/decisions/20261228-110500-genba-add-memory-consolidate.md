---
scope: genba/memory
summary: Add genba memory consolidate command and consolidator role
why: Compile unconsolidated notes and decisions into verified knowledge in one clean PR without nested kaizen auto-update
date: 2026-12-28
sources:
  - apps/genba/src/standalone/memory-consolidate.ts
  - packages/cell/src/domain/memory.ts
  - packages/cell/src/builtin/roles/builtin/consolidator/ROLE.md
tags: [memory, cli, consolidator]
---

- Added `skipMemoryAutoUpdate` plumbing across `RunOptions`, `CellDeps`, and `station-deliver.ts` so consolidation PRs publish without running nested `kaizen`.
- Added built-in `consolidator` role, `DEFAULT_OPERATORS.consolidator`, and `memory-consolidate` line with `deliver.to: new-pr` and `requireAdr: false`.
- Added `consolidationPlanOf` in `packages/cell/src/domain/memory.ts` (exported via `@repo/cell/probes`) to detect stale knowledge, unconsolidated notes/decisions, and memory problems against `baseRef`.
- Added standalone `genba memory consolidate` command supporting `--line`, `--base`, `--dry-run`, `--no-pr`, and `--json`, plus doctor stale memory hint.
- Enforced custom `manifest.memory.dir` and forbade `decisions/` edits for `consolidator` in `guard-validator.ts`.
