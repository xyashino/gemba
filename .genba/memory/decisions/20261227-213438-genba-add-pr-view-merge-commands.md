---
scope: genba/cli
summary: Add genba pr view and genba pr merge commands with Factory sync
why: Expose PR diffs, CI checks, evidence listing, and safe delivered PR merging with automatic Factory state sync
date: 2026-12-27
sources:
  - apps/genba/src/cli/commands/pr.ts
  - apps/genba/src/cli/commands-registry.ts
  - packages/cell/src/ports/forge.port.ts
tags: [cli, forge, pr]
---

- Extend `ForgePort`, `createForgeRouter`, and `guardedForge` with `getPrDetails` and `mergePr`.
- Add `genba pr view <slug> [--json]` returning `{ slug, pr, checks, evidenceFiles }` for any order with a non-null `prNumber`, including blocked draft PRs.
- List relative POSIX paths under `.evidences/<slug>/`, guarding against non-asset slugs and returning `[]` when absent.
- Add `genba pr merge <slug> [--method squash|rebase|merge] [--no-delete-branch] [--json]` refusing orders not in `delivered` status.
- Merge via `forge.mergePr` (default `squash`, `deleteBranch: true`) then call `POST /orders/sync-prs` to mark the order `merged`.
- Exit non-zero with a `genba sync` recovery hint if Factory sync fails after a successful remote merge.
