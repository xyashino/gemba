---
scope: genba/memory
summary: Lock in-MR kaizen to append-only notes and decisions
why: Parallel PRs caused merge conflicts in shared knowledge pages; index matching notes in prompts instead
date: 2026-12-27
---

- Add `guards.appendOnly` boolean (default `false`) to role schema, inherited via `extends`, checked against `existingPaths` in `validateRoleGuards`
- Restrict built-in `kaizen` to append-only `notes/**` and `decisions/**`, forbidding `knowledge/**`
- Enforce custom `manifest.memory.dir` dynamically on the `memory` station in `guardViolations`
- Scope `memoryViolations` to changed paths when all memory changes are new `notes/` or `decisions/` files
- Rename `station-memory.ts` brief section to `Existing Memory Covering Touched Paths` as read-only reference
- Add `relevantMemoryNotes` (newest-first, cap 10), `notesIndexOf`, and `Recent matching notes:` in `## Memory` prompt footer
