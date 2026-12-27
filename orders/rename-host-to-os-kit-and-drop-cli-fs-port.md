---
title: Rename packages/host to packages/os-kit and drop FsPort from apps/genba CliDeps
line: standard
type: refactor
priority: medium
---

## Objective

Rename workspace package `packages/host` (`@repo/host`) to `packages/os-kit` (`@repo/os-kit`) to match the Layer-0 `*-kit` convention, and simplify `apps/genba` by removing `fs: FsPort`, `readTextIfPresent`, and `realpath` (plus `realpathOf`) from `CliDeps` in favor of direct `node:fs` calls and `@repo/os-kit/fs/write-text`.

## Context

- `packages/host/package.json` defines `"name": "@repo/host"` with `"exports": { "./*": "./src/*.ts" }`.
- Six workspace packages depend on `@repo/host` in `package.json`: `apps/genba`, `packages/cell`, `packages/factory`, `packages/forge`, `packages/nitpick`, `packages/runners`.
- `packages/factory/eslint.config.mjs` restricts `'@repo/host/**'` in `src/domain/**/*.ts`.
- `apps/genba/vitest.config.ts` and `apps/genba/vitest.e2e.config.ts` point `globalSetup` to `'../../packages/host/src/__tests__/support/temp-root.ts'`.
- `.nitpick/config.ts` lists allowed `decision-log` scopes (`contract-kit`, `sqlite-kit`, etc.) and does not yet include `os-kit`.
- `README.md` and `.genba/memory/knowledge/architecture.md` reference `packages/host` and `@repo/host`.
- `apps/genba/src/cli/context.ts` defines `CliDeps` with `fs: FsPort`, `readTextIfPresent: (path: string) => string | undefined`, and `realpath?: (path: string) => string`, plus `realpathOf(deps, path)`.
- `apps/genba/src/cli/main.ts` (`depsOf`) wires `fs: createNodeFs()`, `readTextIfPresent`, and `realpath: realpathSync`.
- Zero tests in `apps/genba/src/__tests__/` mock `FsPort`; all 14 CLI test files that build `CliDeps` pass `fs: createNodeFs()` against real temp directories (`checks.test.ts`, `clean.test.ts`, `cli-router.test.ts`, `config-migrate.test.ts`, `daemon-link.test.ts`, `doctor-mechanic.test.ts`, `doctor.test.ts`, `init.test.ts`, `rebase.test.ts`, `run-once-flags.test.ts`, `stats.test.ts`, `sync.test.ts`, `timeline.test.ts`, `update.test.ts`).
- `apps/genba/src/cli/services/timeline-reader.ts` takes `(fs: FsPort, root: string, filter: TimelineFilter)` and is called from `watch-full.ts`, `standalone/main.ts`, `timeline.test.ts`, and `cli-router.test.ts`.
- Three boundary calls in `apps/genba` pass `FsPort` into other workspace packages:
  - `apps/genba/src/cli/services/doctor-probes.ts`: `resolveGuidance(deps.fs, root, ...)` and `memoryProblemsOf(deps.fs, root, memoryDir)`.
  - `apps/genba/src/standalone/main.ts`: `createEmbeddedFactory({ ..., homes: { fs: deps.fs, ... } })`.

## Requirements

- **1. Rename `packages/host` to `packages/os-kit`:**
  - Move `packages/host/` to `packages/os-kit/` (`git mv packages/host packages/os-kit`).
  - Update `packages/os-kit/package.json` `"name"` to `"@repo/os-kit"`.
  - Replace `"@repo/host": "workspace:*"` with `"@repo/os-kit": "workspace:*"` in `apps/genba/package.json`, `packages/cell/package.json`, `packages/factory/package.json`, `packages/forge/package.json`, `packages/nitpick/package.json`, and `packages/runners/package.json`, then run `bun install` to update `bun.lock`.
  - Replace every `@repo/host/...` import with `@repo/os-kit/...` across `apps/` and `packages/` (source and tests).
  - Update `'@repo/host/**'` to `'@repo/os-kit/**'` in `packages/factory/eslint.config.mjs`.
  - Update `globalSetup` to `'../../packages/os-kit/src/__tests__/support/temp-root.ts'` in `apps/genba/vitest.config.ts` and `apps/genba/vitest.e2e.config.ts`.
  - Add `os-kit` to the `decisionLog` `scopes` regex in `.nitpick/config.ts` and run `bun run nitpick:sync`.
  - Update `packages/host` / `@repo/host` references in `README.md` and `.genba/memory/knowledge/architecture.md`.

- **2. Drop `FsPort`, `readTextIfPresent`, and `realpath` from `apps/genba` `CliDeps`:**
  - Remove `fs`, `readTextIfPresent`, and `realpath` from `CliDeps`, and remove `realpathOf` from `apps/genba/src/cli/context.ts`; callers use `realpathSync` from `node:fs` directly.
  - Provide small shared helpers (`readTextIfPresent`, `listSorted`, `filesAt`) in `apps/genba/src/cli/context.ts` or `apps/genba/src/cli/fs.ts` where reused across files.
  - Remove `createNodeFs`, `readTextIfPresent`, and `realpath` wiring from `depsOf()` in `apps/genba/src/cli/main.ts`.
  - Replace `deps.fs.*` calls across `apps/genba/src/` (`cli/context.ts`, `cli/daemon-link.ts`, `cli/commands/{clean,config,doctor,init,update,watch-full}.ts`, `cli/services/{cleaner,orders-reader,doctor-probes,timeline-reader}.ts`, `standalone/{main,rebase}.ts`):
    - `exists` -> `existsSync(path)`
    - `readText` -> `readFileSync(path, 'utf8')`
    - `writeText` -> `writeTextFile(path, text, mode)` from `@repo/os-kit/fs/write-text` (keeps atomic writes + parent dir creation)
    - `removeDir` -> `rmSync(path, { recursive: true, force: true })`
    - `list` -> `existsSync(dir) ? readdirSync(dir).sort() : []`
    - `filesAt` -> recursive sorted non-dotfile traversal matching `packages/os-kit/src/fs/node-fs.ts`
  - Drop the `fs: FsPort` parameter from `timelineReader` so its signature is `timelineReader(root, filter)`.
  - Pass `createNodeFs()` directly at the 3 boundary calls: `resolveGuidance` and `memoryProblemsOf` in `doctor-probes.ts`, and `homes.fs` in `standalone/main.ts`.
  - Update all 14 CLI test files in `apps/genba/src/__tests__/` to remove `fs`, `readTextIfPresent`, and `realpath` from `CliDeps` fixtures, update `timelineReader` calls in `timeline.test.ts` and `cli-router.test.ts`, and have `run-once-flags.test.ts` rely on the real temp dir lacking `.genba/lines/<name>.yml`.
  - Keep `apps/genba/eslint.config.mjs` walls intact (no `node:fs` in `src/domain/`), follow declaration order (`constants -> types -> private helpers -> exported functions`), and omit redundant comments in touched files.

## Unchanged

- All exported file paths, function signatures, types, and runtime behavior inside `packages/os-kit/src/`.
- All CLI commands, flags, exit codes, stdout/stderr text, `--json` output shapes, atomic writes in `init` / `config migrate`, and `orders import` file discovery order.
- `@repo/cell` and `@repo/factory` public APIs and `FsPort` definitions.
- Existing test assertions across the monorepo.

## Out of scope

- Removing `FsPort` or `createNodeFs` from `packages/os-kit`, `packages/cell`, or `packages/factory`.
- Splitting large CLI files (`cli/main.ts`, `standalone/rebase.ts`, `cli/services/doctor-probes.ts`).
- Editing historical ADR files in `.genba/memory/decisions/` or historical notes in `.genba/memory/notes/`.

## Done when

- [ ] `packages/host/` no longer exists and `packages/os-kit/package.json` has `"name": "@repo/os-kit"`
- [ ] No `@repo/host` or `packages/host` references remain in `apps/`, `packages/`, `.nitpick/`, `README.md`, or `.genba/memory/knowledge/`
- [ ] `CliDeps` in `apps/genba/src/cli/context.ts` has no `fs`, `readTextIfPresent`, or `realpath` fields, and `realpathOf` is removed
- [ ] `timelineReader` in `apps/genba/src/cli/services/timeline-reader.ts` no longer takes `FsPort`
- [ ] `createNodeFs` in `apps/genba/src/` appears only at the `@repo/cell` (`doctor-probes.ts`) and `@repo/factory` (`standalone/main.ts`) boundary calls
- [ ] All 14 CLI test files in `apps/genba/src/__tests__/` build `CliDeps` without `fs`, `readTextIfPresent`, or `realpath`, with existing assertions preserved
- [ ] `bun run nitpick:check`, `bun run lint`, `bun run check-types`, `bun run test`, `bun run format:check`, and `bun run build` pass across the repo
- [ ] One ADR entry added in `.genba/memory/decisions/`
