---
scope: repo
summary: Migrate monorepo linter from ESLint to Oxlint
why: Replace ESLint with faster strict Oxlint config while keeping all import walls and custom repo rules
date: 2026-12-27
sources:
  - packages/oxlint-config/base.ts
  - packages/oxlint-config/plugins/repo.ts
  - .nitpick/config.ts
---

- Added `@repo/oxlint-config` with `base.ts`, `react.ts`, and `plugins/repo.ts`
  - Enforces `correctness: 'error'`, `--deny-warnings`, `typescript/no-explicit-any`, and strict eslint/typescript rules
  - Custom `repo` plugin enforces `no-barrel-exports`, `no-double-cast`, and `no-undeclared-env-vars` against `turbo.json`
- Removed `packages/eslint-config`, all `eslint.config.mjs` files, and all ESLint dependencies from catalog and `bun.lock`
- Migrated all 13 workspace packages and `apps/genba` to `oxlint.config.ts` preserving import boundaries and arrow-function rules
- Migrated 3 `eslint-disable-next-line` comments to `oxlint-disable-next-line`
- Fixed newly surfaced `unicorn` lint violations in `forge`, `factory`, `cell`, `nitpick`, and `genba`
- Updated `.nitpick/config.ts`, `.nitpick/entry.md`, generated agent docs, and `.genba/memory/knowledge/architecture.md`
