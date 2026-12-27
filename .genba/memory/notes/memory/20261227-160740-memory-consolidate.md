---
title: Memory consolidator and consolidation plan
summary: Single-writer consolidator compiles notes/decisions into knowledge with skipMemoryAutoUpdate and custom memory.dir guard rewrite
paths:
  - apps/genba/src/standalone/memory-consolidate.ts
  - apps/genba/src/builtin/lines/memory-consolidate.yml
  - apps/genba/src/cli/services/doctor-probes.ts
  - packages/cell/src/builtin/roles/builtin/consolidator/**
  - packages/cell/src/domain/memory.ts
  - packages/cell/src/probes.ts
  - packages/cell/src/runtime/guard-validator.ts
  - packages/cell/src/runtime/station-deliver.ts
  - packages/line/src/manifest.ts
sources:
  - apps/genba/src/standalone/memory-consolidate.ts
  - apps/genba/src/builtin/lines/memory-consolidate.yml
  - apps/genba/src/cli/services/doctor-probes.ts
  - packages/cell/src/builtin/roles/builtin/consolidator/ROLE.md
  - packages/cell/src/domain/memory.ts
  - packages/cell/src/probes.ts
  - packages/cell/src/runtime/guard-validator.ts
  - packages/cell/src/runtime/station-deliver.ts
  - packages/line/src/manifest.ts
  - .genba/memory/decisions/20261227-155500-genba-add-memory-consolidate.md
verifiedAt: fae47cd
---

# Memory consolidator and consolidation plan

- `genba memory consolidate [--line <name>] [--base <ref>] [--dry-run] [--no-pr] [--json]` runs built-in `consolidator` off `baseRef` to compile `notes/` and `decisions/` into `knowledge/` and open one `docs(memory)` PR.
- `BUILTIN_LINES['memory-consolidate']` is used in memory when `.genba/lines/memory-consolidate.yml` is absent; operator fallback is `consolidator` -> `kaizen` -> `DEFAULT_OPERATORS.consolidator`.
- `consolidationPlanOf` (`@repo/cell/probes`) marks `knowledge/` pages stale on `missing-verified-at`, `invalid-verified-at` (bad format or non-ancestor of `baseRef`), or `paths-changed`; unconsolidated `notes/` and `decisions/` diff from `git merge-base --octopus` across valid `verifiedAt` SHAs, or list all files when none are valid.
- `skipMemoryAutoUpdate?: boolean` skips nested `runMemoryAutoUpdate` in `station-deliver.ts` while preserving `publishPr` when `deliver.to === 'new-pr'`.
- `guard-validator.ts` rewrites `consolidator` `allowPaths` from `.genba/memory/**` to `<manifest.memory.dir>/**` when `manifest.memory.dir` is custom.
- `--dry-run` and `up-to-date` exit `0` without calling `hc` or mutating git; `--no-pr` runs with `deliver: false`, `skipOrderRemoval: true`, and `skipMemoryAutoUpdate: true`.
- `genba doctor` stale `verifiedAt` warnings append ``(run `genba memory consolidate`)``.
