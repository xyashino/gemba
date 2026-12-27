---
title: Make in-MR kaizen append-only and index matching notes in prompts
line: standard
type: feat
priority: high
plan: incremental-memory
---

## Objective

Prevent `.genba/memory/knowledge/` merge conflicts across parallel PRs and multiple machines by locking in-MR `kaizen` to append-only `notes/` and `decisions/` files, and surface matching `notes/` in `## Memory` prompts so new learnings are read immediately after merge.

## Context

- `packages/cell/src/builtin/roles/builtin/kaizen/ROLE.md` currently sets `guards.allowPaths: ['.genba/memory/**']` and instructs `kaizen` to edit existing `knowledge/` pages and bump `verifiedAt` inside every order MR.
- `packages/cell/src/runtime/station-memory.ts` runs `kaizen` during `deliver` when `manifest.memory.enabled && manifest.memory.autoUpdate`, passing `matchingMemoryPages` as `## Potentially Stale Memory Pages`.
- `packages/cell/src/domain/role.ts` defines `guardsSchema` (`requireDiff`, `preserveCommits`, `forbidPaths`, `allowPaths`, `checks`) and pure `validateRoleGuards`.
- `packages/cell/src/runtime/guard-validator.ts` enforces `validateRoleGuards` and `memoryViolations` on `genba operator done`; `memoryViolations` already narrows checks to changed files when only `decisions/` changed.
- `packages/cell/src/domain/guidance.ts` defines `knowledgeIndexOf`, which reads `<memoryDir>/knowledge/**/*.md` only.
- `packages/line/src/memory.ts` defines pure `parseMemoryPage`, `rankMemoryPages`, and `matchingMemoryPages` (zero IO).
- `packages/cell/src/runtime/station-operator.ts` calls `knowledgeIndexOf` + `rankMemoryPages` and passes `memory: { dir, pages }` to `promptFooter` (`packages/cell/src/runtime/prompt.ts`).
- `packages/cell/src/domain/**` and `packages/line/**` must remain pure with zero IO (ESLint walls in `packages/cell/eslint.config.mjs` and `packages/line`).

## Requirements

- Add optional `appendOnly` guard to `packages/cell/src/domain/role.ts`:
  - Add `appendOnly: z.boolean().default(false)` to `guardsSchema`.
  - Add optional `existingPaths?: ReadonlySet<string>` to `RoleGuardSnapshot`.
  - In `validateRoleGuards`, when `role.config.guards.appendOnly` is `true` and `existingPaths` is provided, report a violation for every path in `changedPaths` that is present in `existingPaths` (rejecting edits and deletions of pre-existing files while allowing newly added files).
  - Ensure child roles using `extends` inherit `appendOnly` unless explicitly overridden.
- Enforce append-only, no-`knowledge/` writes for in-MR `kaizen`:
  - Update `packages/cell/src/builtin/roles/builtin/kaizen/ROLE.md`:
    - Set `guards.appendOnly: true`.
    - Set `guards.allowPaths` to `['.genba/memory/notes/**', '.genba/memory/decisions/**']` and `guards.forbidPaths` to `['.genba/memory/knowledge/**']`.
    - Update role instructions: never edit or delete existing files; never modify `knowledge/`; only add new timestamped files under `notes/<topic>/YYYYMMDD-HHmmss-<slug>.md` (with `title`, `summary`, `paths`, `sources`, `verifiedAt`) or `decisions/YYYYMMDD-HHmmss-<slug>.md` (with `summary`, `why`, optional `supersedes`).
  - In `packages/cell/src/runtime/station-operator.ts` and `packages/cell/src/runtime/guard-validator.ts`:
    - When `role.config.guards.appendOnly` is `true`, capture the set of existing repo-relative file paths before the station starts (under `manifest.memory.dir` for the `memory` station, or workspace tracked/existing files for general roles) and pass it as `existingPaths` in `GuardTarget` / `RoleGuardSnapshot`.
    - For the `memory` station (`stationId === 'memory'`), enforce dynamically against `manifest.memory.dir` (not only hardcoded `.genba/memory`) that every changed path is under `<memory.dir>/notes/` or `<memory.dir>/decisions/` and never under `<memory.dir>/knowledge/`, so custom `manifest.memory.dir` configs are equally protected.
    - In `memoryViolations` (`packages/cell/src/runtime/guard-validator.ts`), when all changed memory paths are newly added files under `decisions/` or `notes/` (no deletions or edits to existing memory pages), scope reported problems to the newly added paths so unrelated pre-existing memory issues do not block an order PR.
  - In `packages/cell/src/runtime/station-memory.ts`:
    - Rename the brief section from `## Potentially Stale Memory Pages` to `## Existing Memory Covering Touched Paths` with explicit guidance to read them only to avoid duplicating facts, and not to edit them.
- Surface matching `notes/` on the prompt read path:
  - In `packages/line/src/memory.ts`, add pure `relevantMemoryNotes(notes: readonly MemoryPage[], orderText: string, limit?: number): MemoryPage[]`:
    - Selects notes whose `paths` match `orderText` using the same normalized path prefix matching as `rankMemoryPages`.
    - Sorts timestamped `YYYYMMDD-HHmmss-` note filenames newest-first, with deterministic path tie-breaker for non-timestamped notes.
    - Caps results at `limit` (default `10`).
  - In `packages/cell/src/domain/guidance.ts`, add `notesIndexOf(fs, root, memoryDir): Promise<MemoryPage[]>` reading `<memoryDir>/notes/**/*.md` via `parseMemoryPage`, sorted by path.
  - In `packages/cell/src/runtime/prompt.ts`, extend `MemoryGuidance` with optional `notes?: readonly MemoryPage[]` and render a compact `Recent matching notes:` subsection inside `## Memory` using `memoryLineOf` when `notes` is non-empty (omit when empty).
  - In `packages/cell/src/runtime/station-operator.ts`, when `manifest.memory.enabled` is `true`, load `notesIndexOf`, compute `relevantMemoryNotes(notes, orderText)`, and include them in `MemoryGuidance`.
- Add black-box tests:
  - `packages/line/src/__tests__/memory.test.ts`: `relevantMemoryNotes` matches relevant paths only, orders timestamped notes newest-first, respects `limit`, and verifies exported TypeScript types.
  - `packages/cell/src/__tests__/`: tests covering `guards.appendOnly` (blocks modify/delete of existing files, allows new files), built-in `kaizen` rejecting `knowledge/` edits and existing-note edits while accepting new `notes/<topic>/YYYYMMDD-HHmmss-<slug>.md`, custom `manifest.memory.dir` enforcement, `notesIndexOf`, and `promptFooter` rendering `Recent matching notes:` only when matching notes exist.
- Add one ADR entry in `.genba/memory/decisions/` following `.agents/rules/decision-log.md`.

## Open decisions

- Default cap for matched notes in `## Memory` prompt | default: `10` newest matching notes so prompt size stays bounded as notes accumulate between consolidations.
- Timestamp naming check on new notes in `kaizen` | default: instruct `notes/<topic>/YYYYMMDD-HHmmss-<slug>.md` in `kaizen/ROLE.md` and enforce append-only via `existingPaths` rather than rejecting hand-written non-timestamped notes in `memoryProblemsOf`.

## Out of scope

- `genba memory consolidate` CLI command and consolidator role (handled in `genba-memory-consolidate`).
- Modifying existing files under `.genba/memory/knowledge/` or `.genba/memory/notes/`.
- Cross-machine `herdr-core` `docs` sync or git telemetry branches.

## Done when

- [ ] Built-in `kaizen` fails guard validation if it modifies `knowledge/**` or edits/deletes any existing file under `notes/` or `decisions/`
- [ ] Built-in `kaizen` passes guard validation when adding a new valid note under `<memory.dir>/notes/<topic>/` or decision under `<memory.dir>/decisions/`
- [ ] Custom `manifest.memory.dir` enforces the same append-only and no-`knowledge/` boundary on the `memory` station
- [ ] `## Memory` in rendered station prompts lists ranked `knowledge/` pages plus up to 10 matching `notes/` pages (omitted when none match)
- [ ] `bun run --filter @repo/line test && bun run --filter @repo/cell test` pass
- [ ] `bun run --filter @repo/line lint && bun run --filter @repo/cell lint` pass
- [ ] `bun run --filter @repo/line check-types && bun run --filter @repo/cell check-types` pass
- [ ] `bun run format:check` and `bun run nitpick:check` pass
