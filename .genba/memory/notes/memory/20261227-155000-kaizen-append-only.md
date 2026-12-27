---
title: Append-only kaizen and prompt note indexing
summary: In-MR kaizen only adds new notes/decisions; prompts inject up to 10 newest matching notes
paths:
  - packages/cell/src/builtin/roles/builtin/kaizen/**
  - packages/cell/src/domain/role.ts
  - packages/cell/src/domain/guidance.ts
  - packages/cell/src/runtime/guard-validator.ts
  - packages/cell/src/runtime/prompt.ts
  - packages/cell/src/runtime/station-memory.ts
  - packages/cell/src/runtime/station-operator.ts
  - packages/line/src/memory.ts
  - packages/line/src/runtime-paths.ts
sources:
  - packages/cell/src/builtin/roles/builtin/kaizen/ROLE.md
  - packages/cell/src/domain/role.ts
  - packages/cell/src/domain/guidance.ts
  - packages/cell/src/runtime/guard-validator.ts
  - packages/cell/src/runtime/prompt.ts
  - packages/cell/src/runtime/station-memory.ts
  - packages/cell/src/runtime/station-operator.ts
  - packages/line/src/memory.ts
  - packages/line/src/runtime-paths.ts
  - .genba/memory/decisions/20261227-153640-genba-make-kaizen-append-only.md
verifiedAt: 367af83
---

# Append-only kaizen and prompt note indexing

- `guards.appendOnly` (default `false`, inherited via `extends`) rejects edits and deletions of paths in `RoleGuardSnapshot.existingPaths`, captured before station start in `station-operator.ts`.
- Built-in `kaizen` sets `appendOnly: true`, allows only `.genba/memory/notes/**` and `.genba/memory/decisions/**`, and forbids `.genba/memory/knowledge/**`.
- `guard-validator.ts` also enforces no-`knowledge/` and `notes/`/`decisions/`-only rules dynamically against `manifest.memory.dir` when `stationId === 'memory'`.
- `memoryViolations` scopes checks to changed files when all memory changes are newly added `decisions/` or `notes/` files, so pre-existing memory issues do not block order PRs.
- `station-operator.ts` indexes `<memory.dir>/notes/**/*.md` via `notesIndexOf` and passes `relevantMemoryNotes(notes, orderText)` (timestamped `YYYYMMDD-HHmmss-` newest-first, default cap `10`) to `promptFooter`, which renders `Recent matching notes:` only when non-empty.
- `station-memory.ts` labels matching pages `## Existing Memory Covering Touched Paths` as read-only reference.
