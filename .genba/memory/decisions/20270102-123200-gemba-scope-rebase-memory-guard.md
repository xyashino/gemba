---
scope: gemba/cell
summary: Scope memory guard to changed files during rebase stations
why: Pre-existing stale memory sources on main blocked rebase operator done with 422 guard_failed
date: 2027-01-02
tags: [cell, memory, guard, rebase]
---

- Pass `preserveCommits` into `memoryViolations` in `packages/cell/src/runtime/guard-validator.ts`.
- When `preserveCommits` is true, filter `memoryProblemsOf` results to paths changed by the station so unrelated stale memory files on `main` do not block rebases.
- Match source-path error messages containing `in <path> ` when filtering memory problems.
- Add black-box regression test in `packages/cell/src/__tests__/guard-checks.test.ts`.
