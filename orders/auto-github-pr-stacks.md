---
title: Auto-create and extend GitHub PR stacks on child order delivery
line: standard
type: feat
priority: medium
---

## Objective

When a child order delivers a PR on top of a delivered parent order's open PR, automatically create a native GitHub Pull Request Stack or append the new PR to the parent's existing open stack. No manual "Create a stack" click on GitHub.

## Context

- Child orders already stack branches and PR targets on the parent branch via `resolveBaseBranch` in `packages/cell/src/runtime/worktree.ts` and `publishPr` in `packages/cell/src/runtime/station-deliver.ts`.
- `packages/factory/src/application/procedures/cells/claim-job.procedure.ts` computes `parentBranch` (`parentBranchOf`), and `packages/contracts/src/jobs.contract.ts` exposes `parentBranch` on `JobAssignment`.
- `packages/line/src/manifest.ts` defines `manifest.git` (`provider`, `baseBranch`, `issues`).
- `packages/forge/src/gh.ts` already invokes `gh api` for PR mutations (`PATCH pulls/{id}`).
- `packages/cell/src/ports/forge.port.ts` and `packages/cell/src/adapters/forge/forge.ts` wrap the forge client with `createForgeRouter` and `guardedForge`.
- `packages/forge/src/glab.ts` is the GitLab adapter; GitLab has no GitHub Stacks REST API.

## Verify first

- Confirm the exact GitHub Stacks REST API request/response shape and status codes against the live repo or docs using `gh api repos/{owner}/{repo}/stacks`:
  - `GET /repos/{owner}/{repo}/stacks` (list stacks, check `open`, `number`, `pull_requests[].number`).
  - `POST /repos/{owner}/{repo}/stacks` with `{ "pull_requests": [parentPr, childPr] }` (create new stack, bottom-to-top).
  - `POST /repos/{owner}/{repo}/stacks/{stack_number}/add` with `{ "pull_requests": [childPr] }` (append child PR to existing open stack).
- Confirm behavior when a PR is already a member of the target stack, when the parent PR is already merged/closed, when the parent PR has auto-merge enabled, and when `gh` token lacks `pull_requests: write` permission.
- Confirm whether `packages/cell/src/adapters/forge/secret-guard.ts` needs a passthrough entry for any new `ForgePort` method.

## Requirements

### 1. Config flag

- Add `stacks: z.boolean().default(true)` to `manifest.git` in `packages/line/src/manifest.ts` (matching `issues`).
- When `manifest.git.stacks === false`, skip all stack API calls during delivery.

### 2. Pass parent PR number on job claim

- Add `parentPrNumber: z.number().int().positive().nullable().default(null)` to `JobAssignment` in `packages/contracts/src/jobs.contract.ts`.
- In `packages/factory/src/application/procedures/cells/claim-job.procedure.ts`, populate `parentPrNumber` from the parent order's stored `prNumber` (or `null` if no parent or parent has no `prNumber`).
- Keep `parentBranch` fallback intact if the parent branch was merged and deleted on `origin`.

### 3. Forge stack API (`packages/forge` and `packages/cell`)

- Add `ensurePrStack(spec: EnsurePrStackSpec): Promise<{ stackNumber?: number; warnings: string[] }>` to `RemoteForgeClient` in `packages/forge/src/types.ts` and `ForgePort` in `packages/cell/src/ports/forge.port.ts`, where `EnsurePrStackSpec` has `{ cwd: string; parentPrNumber: number; childPrNumber: number }`.
- Wire it through `createForgeRouter` in `packages/cell/src/adapters/forge/forge.ts` (and `guardedForge` if required).
- In `packages/forge/src/gh.ts`:
  - Fetch `GET /repos/{owner}/{repo}/stacks` (paginate if needed, or match open stacks containing `parentPrNumber` or `childPrNumber`).
  - If an open stack already contains both `parentPrNumber` and `childPrNumber`, return `{ stackNumber, warnings: [] }` (idempotent no-op for retries).
  - If an open stack contains `parentPrNumber` (and not `childPrNumber`), call `POST /repos/{owner}/{repo}/stacks/{stack_number}/add` with `{ pull_requests: [childPrNumber] }`.
  - If no open stack contains `parentPrNumber`, call `POST /repos/{owner}/{repo}/stacks` with `{ pull_requests: [parentPrNumber, childPrNumber] }`.
  - Parse errors cleanly; never throw for unsupported/permission/validation failures (return a descriptive warning instead).
- In `packages/forge/src/glab.ts`:
  - Return `{ warnings: [] }` or a non-fatal warning noting native PR stacks are not supported on GitLab (do not fail delivery).

### 4. Delivery hook (`packages/cell/src/runtime/station-deliver.ts`)

- After `publishPr` returns a `published.number`, if:
  - `deliversOf(job)` is true
  - `job.line.deliver.to === 'new-pr'`
  - `job.manifest.git.stacks !== false`
  - `job.assignment.parentPrNumber !== null`
  - `workspace.baseBranch === job.assignment.parentBranch` (child actually targeted the parent branch, not `manifest.git.baseBranch` fallback)
- Call `job.forgeOf(job.manifest).ensurePrStack({ cwd: workspace.path, parentPrNumber: job.assignment.parentPrNumber, childPrNumber: published.number })`.
- Append returned `warnings` to the delivery result warnings.
- Wrap so any unexpected error from `ensurePrStack` records a warning instead of failing the delivery or rolling back memory commits.

## Open decisions

- Trigger timing | default: Option B — create stack on 2nd delivered PR and append subsequent child PRs via `/stacks/{stack_number}/add` (works with or without `plan:` frontmatter and supports follow-up child orders added later).
- Default value of `manifest.git.stacks` | default: `true` (opt-out with `"stacks": false`).
- GitLab behavior | default: silent no-op (no noisy warning on every GitLab child delivery) unless explicitly logged at debug level.
- Error handling | default: best-effort warning, matching PR label behavior; delivery succeeds even if stacking fails.

## Out of scope

- Auto-merging stacks or calling GitHub's async stack merge endpoint.
- Unstacking, reordering, or removing PRs from a stack on cancel/close.
- Grouping independent sibling PRs that share only `plan:` with no `parent`/`depends_on` link.
- Changing `genba sync` stacked PR detection logic.

## Done when

- [ ] `manifest.git.stacks` exists in `packages/line/src/manifest.ts` with default `true` and is validated by schema tests
- [ ] `claim-job.procedure.ts` populates `parentPrNumber` on `JobAssignment` when a parent order has a `prNumber`
- [ ] `gh.ts` creates a stack via `POST /repos/{owner}/{repo}/stacks` when none exists for `parentPrNumber`
- [ ] `gh.ts` appends `childPrNumber` via `POST /repos/{owner}/{repo}/stacks/{stack_number}/add` when an open stack already contains `parentPrNumber`
- [ ] `gh.ts` is idempotent when both PR numbers are already in the same open stack
- [ ] `station-deliver.ts` calls `ensurePrStack` only when `git.stacks !== false`, `parentPrNumber !== null`, and `workspace.baseBranch === parentBranch`
- [ ] Stack API failure records a delivery warning without failing delivery or rolling back commits
- [ ] Unit tests cover `gh.ts` (create, add, idempotent, API error -> warning), `glab.ts` (no-op), `claim-job.procedure.ts` (`parentPrNumber`), and `station-deliver.ts` (called when stacked, skipped on base fallback / `stacks: false` / API failure warns)
- [ ] One ADR entry added in `.genba/memory/decisions/`
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
