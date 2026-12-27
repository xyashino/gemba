---
title: Migrate monorepo linter from ESLint to Oxlint
line: standard
type: chore
priority: medium
---

## Objective

Replace ESLint (`@repo/eslint-config` + `eslint-plugin-only-warn`) across the monorepo with Oxlint (`@repo/oxlint-config`, strict `correctness: 'error'` and `--deny-warnings`), preserving all existing architectural import boundaries, no-barrel-export and no-double-cast rules, function-style rules, and undeclared turbo env-var checks.

## Context

- `packages/eslint-config/` (`@repo/eslint-config`) provides `base.js` and `react.js` using `eslint`, `@eslint/js`, `typescript-eslint`, `eslint-config-prettier`, `eslint-plugin-turbo`, `eslint-plugin-react`, `eslint-plugin-react-hooks`, `globals`, and `eslint-plugin-only-warn` (all pinned in root `package.json` `workspaces.catalog`).
- Every consumer package (`apps/genba`, `packages/{cell,contract-kit,contracts,eda,factory,forge,host,line,nitpick,prompt,runners,sqlite-kit}`) has an `eslint.config.mjs` and runs `"lint": "eslint src --max-warnings 0"` (except `packages/factory`, which runs `"lint": "eslint src test --max-warnings 0"`).
- Base rules enforced in `packages/eslint-config/base.js`:
  - `turbo/no-undeclared-env-vars` (currently `warn`; promote to `error`).
  - `no-restricted-syntax` banning `ExportAllDeclaration`, `ExportNamedDeclaration[source]` (no barrel exports), and `TSAsExpression[expression.typeAnnotation.type="TSUnknownKeyword"]` (no `as unknown as`).
  - `@typescript-eslint/no-explicit-any: 'error'`.
- Per-package architectural import walls (`no-restricted-imports`) live in:
  - `apps/genba/eslint.config.mjs` (`src/domain/**`, `src/operator/**`, `src/cli/**`)
  - `packages/factory/eslint.config.mjs` (`src/**` + `test/**`, `src/domain/**` excluding `__tests__`, `src/application/**`, `src/application/core/procedure.ts`, `src/db/**`)
  - `packages/cell/eslint.config.mjs` (`src/**`, `src/domain/**`)
  - `packages/contract-kit/eslint.config.mjs` (`src/**` client-safe wall + `func-style` / `prefer-arrow-callback`)
  - `packages/eda/eslint.config.mjs` (`src/**` runtime-agnostic wall + `func-style` / `prefer-arrow-callback`)
- Arrow-function style (`func-style: ['error', 'expression', { allowArrowFunctions: true }]` and `prefer-arrow-callback: 'error'`) is also enforced in `packages/prompt/eslint.config.mjs` and `packages/sqlite-kit/eslint.config.mjs`.
- Three inline suppressions exist in source files:
  - `packages/factory/src/adapters/hono/types.ts` (`@typescript-eslint/no-explicit-any`)
  - `packages/line/src/timeline.ts` (`no-control-regex`)
  - `packages/cell/src/domain/pr-body.ts` (`no-control-regex`)
- `.nitpick/config.ts` includes `eslint-config` in `decisionLog` `scopes`, and `.nitpick/entry.md` + `.genba/memory/knowledge/architecture.md` reference `eslint.config.mjs` and ESLint.

## Verify first

- Check installed `oxlint` version support for:
  - `no-restricted-imports` with `patterns` (`group`, `message`) and whether leading `#` subpath imports (`#adapters/**`) need escaping in Oxlint's pattern matcher.
  - `func-style` and `prefer-arrow-callback` native rules.
  - `jsPlugins` support for custom AST rules (`repo/no-barrel-exports`, `repo/no-double-cast`, `repo/no-undeclared-env-vars`).

## Requirements

- **Create `packages/oxlint-config` (`@repo/oxlint-config`) and remove `packages/eslint-config`:**
  - Export `./base` (`base.ts`) and `./react` (`react.ts`, if needed for future web apps) using `defineConfig` from `oxlint`.
  - Configure `plugins: ['eslint', 'typescript', 'unicorn', 'oxc']`, `categories: { correctness: 'error' }`, `env: { builtin: true }`, `ignorePatterns: ['**/dist/**', '**/coverage/**']`, and strict rules (`no-case-declarations`, `no-empty`, `no-fallthrough`, `no-prototype-builtins`, `no-regex-spaces`, `no-var`, `prefer-const`, `prefer-rest-params`, `prefer-spread`, `typescript/ban-ts-comment`, `typescript/no-empty-object-type`, `typescript/no-explicit-any`, `typescript/no-namespace`, `typescript/no-require-imports`, `typescript/no-unnecessary-type-constraint`, `typescript/no-unsafe-function-type`).
  - Add a custom JS plugin (`packages/oxlint-config/plugins/repo.ts`, resolved via absolute `fileURLToPath(new URL(...))`) implementing and unit-testing:
    - `repo/no-undeclared-env-vars`: checks `process.env.*` against `turbo.json` (`globalEnv`, `globalPassThroughEnv`, task `env`/`passThroughEnv`, plus built-ins like `NODE_ENV`), set to `'error'`.
    - `repo/no-barrel-exports`: bans `ExportAllDeclaration` and `ExportNamedDeclaration` with `source`, set to `'error'`.
    - `repo/no-double-cast`: bans `as unknown as` (`TSAsExpression` whose inner expression is `TSAsExpression` to `TSUnknownKeyword`), set to `'error'`.
  - Add `check-types`, `lint` (`oxlint --deny-warnings`), and `test` scripts to `packages/oxlint-config/package.json`.
  - Remove `packages/eslint-config/`.
- **Migrate all workspace packages and `apps/genba`:**
  - Add `oxlint` to root `package.json` `workspaces.catalog` and remove `@eslint/js`, `eslint`, `eslint-config-prettier`, `eslint-plugin-only-warn`, `eslint-plugin-react`, `eslint-plugin-react-hooks`, `eslint-plugin-turbo`, `globals`, and `typescript-eslint` from root `workspaces.catalog` and all workspace `devDependencies`.
  - Replace `@repo/eslint-config` + `eslint` with `@repo/oxlint-config` + `oxlint` in every consumer `package.json`.
  - Replace every `eslint.config.mjs` with `oxlint.config.ts`, preserving all per-package `no-restricted-imports` walls (`apps/genba`, `packages/factory`, `packages/cell`, `packages/contract-kit`, `packages/eda`) and `func-style` / `prefer-arrow-callback` rules (`contract-kit`, `eda`, `prompt`, `sqlite-kit`).
  - Update `"lint"` scripts in every package to `"oxlint --deny-warnings"` (ensuring `packages/factory` still lints both `src` and `test`, and other packages lint `src`).
  - Update the 3 `eslint-disable-next-line` comments (`packages/factory/src/adapters/hono/types.ts`, `packages/line/src/timeline.ts`, `packages/cell/src/domain/pr-body.ts`) to `oxlint-disable-next-line` with Oxlint rule names.
  - Fix any new real violations surfaced by Oxlint's stricter `correctness` / `unicorn` / `oxc` rules without weakening the config.
- **Update nitpick config, lockfile, and docs:**
  - Run `bun install` to update `bun.lock`.
  - Replace `eslint-config` with `oxlint-config` in `.nitpick/config.ts` `decisionLog` `scopes`, update `.nitpick/entry.md` to reference Oxlint and `oxlint.config.ts`, and run `bun run nitpick:sync`.
  - Update `.genba/memory/knowledge/architecture.md` to reflect `packages/oxlint-config` and `oxlint.config.ts`.

## Unchanged

- All runtime behavior, public APIs, CLI outputs, and test assertions across the monorepo.
- Every architectural import boundary currently enforced by `apps/genba`, `packages/factory`, `packages/cell`, `packages/contract-kit`, and `packages/eda` (verified by negative checks during migration).
- Prohibition of barrel exports, `as unknown as` double casts, `any`, and undeclared Turbo env vars.

## Out of scope

- Adding `scripts/audit.mjs` or workspace `clean:*` / `check-deps` scripts.
- Splitting large source files or refactoring runtime code beyond fixing newly caught lint violations.
- Editing historical ADR entries in `.genba/memory/decisions/`.

## Done when

- [ ] `packages/eslint-config/` and all `eslint.config.mjs` files are removed; no `eslint*` or `typescript-eslint` dependencies remain in `package.json` files or `bun.lock`
- [ ] `packages/oxlint-config/` exists with `base.ts`, custom `repo` plugin (`no-undeclared-env-vars`, `no-barrel-exports`, `no-double-cast`), and passing unit tests for each custom rule
- [ ] Every workspace package and `apps/genba` has `oxlint.config.ts` and runs `oxlint --deny-warnings`, preserving all import-boundary and arrow-function rules
- [ ] All 3 `eslint-disable-next-line` comments are migrated to `oxlint-disable-next-line`
- [ ] `.nitpick/config.ts`, `.nitpick/entry.md`, generated agent docs (`bun run nitpick:check`), and `.genba/memory/knowledge/architecture.md` reference Oxlint / `oxlint-config`
- [ ] `bun run ci:verify` (`format:check`, `lint`, `check-types`, `test`, `build`) and `bun run nitpick:check` pass across the entire monorepo
- [ ] One ADR entry added in `.genba/memory/decisions/`
