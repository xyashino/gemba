---
title: Add genba pr view and genba pr merge CLI commands
line: standard
type: feat
priority: high
depends_on: forge-pr-view-and-merge
plan: genba-dashboard-controls
---

## Objective

Add `genba pr view <slug> [--json]` and `genba pr merge <slug> [--method squash|rebase|merge] [--no-delete-branch] [--json]` so users and UIs can inspect PR diffs/checks/evidence and merge delivered PRs with automatic Factory state sync.

## Context

- `apps/genba/src/cli/commands-registry.ts` registers CLI commands and `USAGE`.
- `apps/genba/src/cli/commands/sync.ts` syncs PR outcomes to Factory via `POST /orders/sync-prs` (`syncPrsContract`).
- `apps/genba/src/cli/commands/checks.ts` uses `forge.getPrChecks` and `summarizeChecks`.
- `packages/forge/src/types.ts` provides `getPrDetails` and `mergePr` (from parent order `forge-pr-view-and-merge`).

## Verify first

- Check where evidence artifacts are stored in the repo (`.evidences/<slug>/` vs path constant in `packages/line/src/runtime-paths.ts`).
- Check how `apps/genba/src/cli/services/factory-queries.ts` resolves an order by slug and handles missing `prNumber`.

## Open decisions

- Allow `genba pr view` on `blocked` orders with a WIP Draft PR | Default: yes, any order with non-null `prNumber`.
- Allow `genba pr merge` on `blocked` orders | Default: no, refuse unless order status is `delivered` and `prNumber` is set.
- Sync failure after successful remote merge | Default: exit non-zero with clear message stating PR merged remotely but Factory sync failed (recoverable via `genba sync`).

## Out of scope

- Merging PRs directly from Factory daemon background loops.
- Dashboard UI changes (`packages/herdr-genba-mod`).

## Done when

- [ ] `genba pr view <slug> --json` outputs `{ slug, pr, checks, evidenceFiles }` where `pr` is `PrDetails`, `checks` is summarized CI checks, and `evidenceFiles` lists relative paths under `.evidences/<slug>/` (empty array when absent).
- [ ] `genba pr view <slug>` prints a readable text summary (title, URL, state, CI, file stats).
- [ ] `genba pr merge <slug> [--method squash|rebase|merge] [--no-delete-branch] [--json]` merges the PR via `forge.mergePr` and calls `POST /orders/sync-prs` to mark the order `merged`.
- [ ] Both commands fail cleanly with non-zero exit when the order does not exist or has no `prNumber`.
- [ ] `USAGE` in `apps/genba/src/cli/commands-registry.ts` documents `pr view` and `pr merge`.
- [ ] Tests cover both commands (success, missing PR, non-delivered merge refusal, sync recovery error) through the public CLI interface.
- [ ] `bun run test` passes
- [ ] `bun run lint` passes
- [ ] `bun run check-types` passes
- [ ] `bun run format:check` passes
