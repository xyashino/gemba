---
title: Add genba memory consolidate command and single-writer consolidator
line: standard
type: feat
priority: high
depends_on: kaizen-append-only-memory
plan: incremental-memory
---

## Objective

Add `genba memory consolidate [--line <name>] [--base <ref>] [--dry-run] [--no-pr] [--json]` so a single-writer run off the base branch compiles unconsolidated `notes/` and `decisions/` from all machines into `.genba/memory/knowledge/`, bumps `verifiedAt`, and opens one clean `docs(memory)` PR.

## Context

- `kaizen-append-only-memory` locks in-MR `kaizen` to append-only `notes/` and `decisions/` files so parallel PRs across machines never conflict on `knowledge/`.
- `apps/genba/src/standalone/rebase.ts` is the reference pattern for standalone commands using `runOrderOnce` (`apps/genba/src/standalone/main.ts`), `BUILTIN_LINES`, `fallbackLine`, `herdrCheck`, `--dry-run`, and `--json`.
- `apps/genba/src/builtin/registry.ts` registers embedded built-in lines (`fast`, `standard`, `feature`, `rebase`); `packages/cell/src/builtin/registry.ts` registers built-in roles (`planner`, `builder`, `doctor`, `kaizen`, `mechanic`, `rebaser`).
- `packages/cell/src/runtime/station-deliver.ts` invokes `runMemoryAutoUpdate` when `deliversOf(job)` is true and `deliver.to === 'new-pr'`. A consolidation run must skip nested `runMemoryAutoUpdate`.
- `apps/genba/src/cli/services/doctor-probes.ts` implements `memoryCheck`, which already detects `knowledge/` pages with paths changed since `verifiedAt` and `memoryProblemsOf` failures.
- `apps/genba/src/cli/main.ts` dispatches CLI commands via `defineCommand` and documents commands in `USAGE`.
- `packages/factory` must never import `@repo/cell`, `@repo/prompt`, `@repo/forge`, or `@repo/runners`; `apps/genba/src/cli/` must never import `@repo/factory/**`; CI tests must not probe real `PATH` or require a live `hc` daemon.

## Requirements

- Add `skipMemoryAutoUpdate?: boolean` plumbing for standalone orders:
  - Thread optional `skipMemoryAutoUpdate?: boolean` through `RunOptions` in `apps/genba/src/standalone/main.ts`, `CellDeps` (`packages/cell/src/runtime/deps.ts`), and `JobContext` (`packages/cell/src/runtime/context.ts`).
  - In `packages/cell/src/runtime/station-deliver.ts`, skip `runMemoryAutoUpdate` when `job.skipMemoryAutoUpdate` is `true`.
- Add built-in `consolidator` role and `memory-consolidate` line:
  - Create `packages/cell/src/builtin/roles/builtin/consolidator/ROLE.md` and register `consolidator` in `packages/cell/src/builtin/registry.ts`:
    - `id: consolidator`, `stage: runtime`, `rules: []`, `skills: []`.
    - `outputs`: `report` (`file: report.md`) and `commit` (`file: commit.txt`, `format: conventional`).
    - `guards`: `requireDiff: false`, `allowPaths: ['.genba/memory/**']`.
    - Instructions: review listed stale `knowledge/` pages, unconsolidated `notes/`, `decisions/`, and memory problems; update `knowledge/*.md` and `knowledge/index.md` with verified facts grounded in current code; deduplicate or remove redundant temporary `notes/` fully absorbed into `knowledge/` (keep standalone pitfall notes that remain useful on their own; never edit or delete `decisions/`); fix broken links and superseded `sources`; bump `verifiedAt` on every verified `knowledge/` page to the provided base short SHA; write `commit.txt` (`docs(memory): consolidate repo knowledge` with bullet summary) and `report.md`.
  - Add `DEFAULT_OPERATORS.consolidator` (matching `kaizen` defaults) in `packages/line/src/manifest.ts`, and resolve operator fallback as `manifest.operators.consolidator ?? manifest.operators.kaizen ?? DEFAULT_OPERATORS.consolidator`.
  - Create `apps/genba/src/builtin/lines/memory-consolidate.yml` and register `'memory-consolidate'` in `apps/genba/src/builtin/registry.ts`:
    - Single station `consolidate` (`kind: operator`, `operator: consolidator`, `inputs: []`).
    - `deliver: { commit: consolidate.commit, report: consolidate.report, to: new-pr, requireAdr: false }`.
- Implement consolidation discovery (`packages/cell/src/domain/memory.ts` or pure helper exported via `@repo/cell/probes`):
  - Given `memory.dir`, parsed `knowledge/`, `notes/`, and `decisions/` pages, current `memoryProblemsOf` results, and git diff checks against target `baseRef`:
    - Identify `staleKnowledge`: `knowledge/` pages missing `verifiedAt`, with non-ancestor/unresolvable `verifiedAt`, or where `git diff --stat <verifiedAt>..<baseRef> -- <paths>` is non-empty.
    - Identify `unconsolidatedNotes` and `unconsolidatedDecisions`: files under `notes/` or `decisions/` changed/added in `<oldestVerifiedAt>..<baseRef>` (using the earliest valid `verifiedAt` across `knowledge/` pages that is an ancestor of `baseRef`), or all `notes/` and `decisions/` when no valid `verifiedAt` exists.
    - Identify `problems`: current `memoryProblemsOf` findings.
    - Return a deterministic `ConsolidationPlan`: `{ baseRef, baseShortSha, staleKnowledge, unconsolidatedNotes, unconsolidatedDecisions, problems, needsConsolidation }`.
- Implement standalone command `apps/genba/src/standalone/memory-consolidate.ts`:
  - `runMemoryConsolidate(deps, options)` with `{ line?: string; base?: string; dryRun: boolean; noPr: boolean; json: boolean }`.
  - Fail with `CliError` when `manifest.memory.enabled` is `false`.
  - Validate `--line` (default `'memory-consolidate'`) via `isAssetName`; if `.genba/lines/<name>.yml` exists use it, else for default `'memory-consolidate'` fall back in-memory to `BUILTIN_LINES['memory-consolidate']` (injecting resolved `consolidator` operator from `manifest.operators.consolidator ?? manifest.operators.kaizen ?? DEFAULT_OPERATORS.consolidator`).
  - Resolve `baseRef`: `--base` if provided (verified with `deps.git.hasCommit`), else best-effort `git fetch origin` followed by `deps.git.baseRef(root, manifest.git.baseBranch)`.
  - Compute `ConsolidationPlan` against `baseRef`.
  - When `options.dryRun` is `true` OR `!plan.needsConsolidation`:
    - Print human summary (or `--json` payload `{ dryRun, status: 'would-consolidate' | 'up-to-date', plan }`) and return `EXIT.ok` without requiring `herdr-core`, creating a worktree, or pushing.
  - Otherwise:
    - Check `herdrCheck(deps, root)` and fail fast with `hc server start` guidance when `herdr-core` is unavailable (matching `apps/genba/src/standalone/rebase.ts`).
    - Synthesize a `ParsedOrder` with slug `consolidate-memory-<YYYYMMDD-HHmmss>`, `type: 'docs'`, `line: resolvedLine.name`, and structured Markdown body containing `baseShortSha`, `staleKnowledge`, `unconsolidatedNotes`, `unconsolidatedDecisions`, and `problems`.
    - Run `runOrderOnce(deps, order, { deliver: !options.noPr, baseRef, skipOrderRemoval: true, skipMemoryAutoUpdate: true, fallbackLine: resolvedLine.fallbackLine })`.
- Wire CLI & doctor hint:
  - Register `memory consolidate [--line <name>] [--base <ref>] [--dry-run] [--no-pr] [--json]` in `apps/genba/src/cli/main.ts` and document it in `USAGE`.
  - In `apps/genba/src/cli/services/doctor-probes.ts` (`memoryCheck`), append `(run \`genba memory consolidate\`)` to the stale `verifiedAt` warning message.
- Add black-box tests:
  - `packages/cell/src/__tests__/`: `consolidator` role parsing/guards and `skipMemoryAutoUpdate: true` skipping `runMemoryAutoUpdate` during delivery.
  - `apps/genba/src/__tests__/memory-consolidate.test.ts`: `--dry-run` (human + `--json`, zero `hc` calls), no-op `'up-to-date'` when nothing is stale or unconsolidated, disabled memory error, `herdrCheck` fail-fast when consolidation is needed and `hc` is stopped, and `--no-pr` wiring (`deliver: false`, `skipOrderRemoval: true`, `skipMemoryAutoUpdate: true`).
  - Verify `doctor-probes` stale warning hint in existing doctor tests.
- Add one ADR entry in `.genba/memory/decisions/` following `.agents/rules/decision-log.md`.

## Open decisions

- Custom `manifest.memory.dir` with built-in `consolidator` role | default: `consolidator/ROLE.md` uses `allowPaths: ['.genba/memory/**']` and `station-operator.ts` / `guard-validator.ts` enforces `<memory.dir>/**` for `consolidator` when `manifest.memory.dir` differs from `.genba/memory`.
- Retaining vs pruning absorbed notes | default: consolidator may prune redundant notes only when fully merged into `knowledge/` and no remaining links break (validated live by `memoryProblemsOf`), while never editing or deleting `decisions/`.

## Out of scope

- Automatic background scheduling or cron consolidation inside Factory.
- Editing code, tests, or docs outside `manifest.memory.dir`.
- Cross-machine `herdr-core` `docs` state sync or Harness2 probing.

## Done when

- [ ] `genba memory consolidate --dry-run [--json]` lists stale `knowledge/` pages, unconsolidated `notes/`/`decisions/`, and memory problems without spawning `hc` or mutating git
- [ ] `genba memory consolidate` exits `0` with `'up-to-date'` when no pages are stale, no new notes/decisions exist, and no memory problems are found
- [ ] `genba memory consolidate --no-pr` runs the `consolidator` line locally with `skipOrderRemoval: true` and `skipMemoryAutoUpdate: true`
- [ ] `genba memory consolidate` opens a single `docs(memory)` PR off `baseRef` without running nested `kaizen` auto-update
- [ ] `genba doctor` stale memory warning suggests `genba memory consolidate`
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
