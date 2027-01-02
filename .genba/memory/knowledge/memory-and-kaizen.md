---
title: Memory and Kaizen
summary: Memory layers, manifest.memory flags, prompt injection, in-MR kaizen auto-update, and genba doctor checks
paths:
  - packages/line/src/memory.ts
  - packages/line/src/manifest.ts
  - packages/cell/src/domain/memory.ts
  - packages/cell/src/domain/guidance.ts
  - packages/cell/src/builtin/roles/builtin/kaizen/**
  - packages/cell/src/runtime/station-memory.ts
  - packages/cell/src/runtime/station-deliver.ts
  - packages/cell/src/runtime/station-operator.ts
  - packages/cell/src/runtime/guard-validator.ts
  - apps/gemba-core/src/cli/services/doctor-probes.ts
sources:
  - packages/line/src/memory.ts
  - packages/line/src/manifest.ts
  - packages/cell/src/domain/memory.ts
  - packages/cell/src/domain/guidance.ts
  - packages/cell/src/builtin/roles/builtin/kaizen/ROLE.md
  - packages/cell/src/builtin/roles/builtin/consolidator/ROLE.md
  - packages/cell/src/runtime/station-memory.ts
  - packages/cell/src/runtime/station-deliver.ts
  - packages/cell/src/runtime/station-operator.ts
  - packages/cell/src/runtime/guard-validator.ts
  - apps/gemba-core/src/cli/services/doctor-probes.ts
  - apps/gemba-core/src/standalone/memory-consolidate.ts
  - .genba/memory/decisions/20261214-200833-genba-replace-dream-with-memory-flags.md
  - .genba/memory/decisions/20261219-231635-genba-run-kaizen-before-pr-create.md
  - .genba/memory/decisions/20261220-115847-genba-add-config-versioning.md
  - .genba/memory/decisions/20261227-153640-genba-make-kaizen-append-only.md
  - .genba/memory/decisions/20261228-110500-genba-add-memory-consolidate.md
  - .genba/memory/decisions/20270102-123200-gemba-scope-rebase-memory-guard.md
verifiedAt: d712ba2
---
# Memory and Kaizen

See [Index](./index.md) and [Lines, Roles, and Cell Runtime](./lines-and-roles.md).

## Memory Layers

- **Episodic (`.genba-local/runs/<orderId>/`)**: station logs, `failures.log`, and deterministic `summary.md` written on delivery or escalation.
- **Semantic (`.genba/memory/`: `knowledge/`, `notes/`, `decisions/`)**: Git-committed Markdown with YAML frontmatter:
  - `knowledge/`: linked reference wiki, one subject per page (`index.md` entry). Required: `title`, `summary`, `sources` (repo files); optional `paths`, `verifiedAt`.
  - `notes/<topic>/`: single standalone fact or pitfall. Required: `title`, `summary`, `sources`.
  - `decisions/`: ADRs explaining lasting choices. Required: `summary`, `why`; optional `supersedes: <older filename without .md>`. Added by `kaizen`, orders with `requireAdr: true`, or repo `decision-log` rule.
- **Procedural (`.agents/skills/`, `.agents/rules/`, `.genba/roles/`)**: reusable workflows and mandatory rules.

## Config Flags (`manifest.memory`)

`.genba/config.json` accepts `"memory": ".genba/memory"` (legacy string shorthand; `migrateManifestConfig` `0 -> 1` normalizes to `{ enabled: true, dir, autoUpdate: false }` in memory or on `genba config migrate`) or `{ enabled, dir, autoUpdate }` (`packages/line/src/manifest.ts`).

- When `memory.enabled` is `false`: skips `## Memory` prompt injection, live memory guards, pre-deliver updates, and `doctor` memory checks (`memory: disabled`).
- When `memory.enabled` and `memory.autoUpdate` are `true`: `station-deliver.ts` runs `runMemoryAutoUpdate` (`station-memory.ts`) only for `deliversOf(job)` with `deliver.to === 'new-pr'`, right before `pushBranch` and `publishPr`.

## Read Path (Prompt Injection)

- Cells never dump full memory content into prompts.
- When `memory.enabled` is `true`, `station-operator.ts` indexes `<memory.dir>/knowledge/**/*.md` (`knowledgeIndexOf`), ranks pages whose `paths` overlap the order text first (`rankMemoryPages`), and emits `## Memory` in `promptFooter` (`prompt.ts`).
- `station-operator.ts` also indexes `<memory.dir>/notes/**/*.md` (`notesIndexOf`) and passes `relevantMemoryNotes(notes, orderText)` (timestamped `YYYYMMDD-HHmmss-` newest-first, default cap `10`) to `promptFooter`, rendering `Recent matching notes:` when non-empty.
- Agents read relevant pages and follow links on demand.

## Write Path (Append-Only `kaizen` & `gc memory consolidate`)

- `runMemoryAutoUpdate` (`station-memory.ts`) runs the `kaizen` operator (`manifest.operators.kaizen ?? DEFAULT_OPERATORS.kaizen`) in the order worktree during `runDeliverStation` only when `deliversOf(job)` is `true` and `deliver.to === 'new-pr'` (and `skipMemoryAutoUpdate` is not set), after template validation and initial outgoing secret scan.
- Inputs: order title/body, changed paths, `failures.log` entries, potentially stale memory pages (`matchingMemoryPages`, labeled read-only reference), and full diff since `workspace.baseSha`.
- Built-in `kaizen` (`packages/cell/src/builtin/roles/builtin/kaizen/ROLE.md`) sets `requireDiff: false`, `appendOnly: true`, `allowPaths: ['.genba/memory/notes/**', '.genba/memory/decisions/**']`, and `forbidPaths: ['.genba/memory/knowledge/**']` — trivial changes finish without edits. `guard-validator.ts` also enforces no-`knowledge/` and `notes/`/`decisions/`-only rules dynamically against `manifest.memory.dir` when `stationId === 'memory'`.
- `guards.appendOnly` rejects edits and deletions of paths in `RoleGuardSnapshot.existingPaths` captured before station start.
- Edits are committed on the same order branch (`docs(memory): update repo memory`). If `kaizen` blocks, fails, or hits `env_error`, `runMemoryAutoUpdate` resets the worktree to `beforeSha`, discards changes, and delivers the PR with a warning.
- `runDeliverStation` records `beforeMemorySha`, re-runs `outgoingFindings` on commits added by `kaizen` before `pushBranch`, and rolls back (`resetHard` + `discardChanges`) to `beforeMemorySha` if that scan, `pushBranch`, or `publishPr` fails (only when `kaizen` produced a commit).
- `gc memory consolidate [--line <name>] [--base <ref>] [--dry-run] [--no-pr] [--json]` (`apps/gemba-core/src/standalone/memory-consolidate.ts`) compiles unconsolidated `notes/` and `decisions/` into `knowledge/` as a single writer off `baseRef` with `skipMemoryAutoUpdate: true`. Operator resolves `manifest.operators.consolidator`, else `manifest.operators.kaizen` (overriding `profile: 'consolidator'`), else `DEFAULT_OPERATORS.consolidator`. `consolidatorRoleFor` overrides guards at runtime to `allowPaths: [<memory.dir>/**]` and forbids `<decisionsDir>/**`. Exits `0` without calling `hc` on `--dry-run` or `up-to-date`.

## Live Guards & `gc doctor`

- `memoryProblemsOf` (`packages/cell/src/domain/memory.ts`) runs live in `guard-validator.ts` on any change under `memory.dir` (when `memory.enabled`) and in `gc doctor` (`memoryCheck` in `doctor-probes.ts`):
  - Broken relative links inside `memory.dir` fail.
  - Missing `title`/`summary`/`sources` on `knowledge/` or `notes/`, or missing `summary`/`why` on `decisions/`, fail.
  - Non-repo `sources` (URLs, PR numbers, `.genba-local/`, missing files) on `knowledge/` or `notes/` fail (historical `decisions/` are exempt).
  - `knowledge/` or `notes/` pages citing a `decisions/` record replaced via `supersedes` fail.
  - `memoryViolations` scopes checks to changed files when all memory changes are newly added `decisions/` or `notes/` files, or when `preserveCommits` is true (rebase stations), so pre-existing stale memory issues on `main` do not block order PRs or rebases.
  - `doctor` warns when `git diff --stat <verifiedAt>..HEAD -- <paths>` is non-empty and hints `(run \`genba memory consolidate\`)`.
- Pitfalls:
  - `doctor` silently skips staleness if `git diff <verifiedAt>..HEAD` fails — set `verifiedAt` to a commit reachable on base (`git merge-base --is-ancestor <sha> origin/main`).
  - `parseMemoryPage` uses YAML `failsafe` schema (`packages/line/src/memory.ts`) so all-digit short SHAs keep leading zeros.
