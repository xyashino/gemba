---
scope: genba
summary: Auto-create and extend GitHub PR stacks on child order delivery
why: Child PRs targeted parent branches without forming native GitHub stacks
date: 2026-12-28
sources:
  - packages/line/src/manifest.ts
  - packages/contracts/src/jobs.contract.ts
  - packages/factory/src/application/procedures/cells/claim-job.procedure.ts
  - packages/forge/src/gh.ts
  - packages/forge/src/glab.ts
  - packages/cell/src/runtime/station-deliver.ts
tags: [forge, github, stacks, delivery]
---

- Added `manifest.git.stacks` boolean flag defaulting to `true` (opt-out with `false`)
- Added `parentPrNumber` to `JobAssignment` and populated it in `claim-job.procedure.ts` when parent is `delivered`
- Added `ensurePrStack` to `RemoteForgeClient`, `createForge`, `ForgePort`, `createForgeRouter`, and `guardedForge`
  - `gh.ts` paginates `GET /repos/{owner}/{repo}/stacks?per_page=100&page=N` for open stacks
  - Creates stack via `POST /repos/{owner}/{repo}/stacks` with `-F pull_requests[]=...` when none contains parent
  - Appends child via `POST /repos/{owner}/{repo}/stacks/{number}/add` when open stack contains parent only
  - Returns no-op when both PR numbers are already in the same open stack
  - Returns warnings instead of throwing on `ForgeError`
  - `glab.ts` returns silent no-op `{ warnings: [] }`
- Hooked `ensurePrStack` in `station-deliver.ts` after `publishPr` when `git.stacks !== false`, `parentPrNumber !== null`, and `workspace.baseBranch === parentBranch`
- Wrapped delivery hook so stack errors record warnings without failing delivery or rolling back memory commits
