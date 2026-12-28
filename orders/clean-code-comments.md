---
title: Enable repo/no-comments and remove code comments
line: standard
type: chore
priority: medium
depends_on: add-no-comments-lint-rule
---

## Objective

Set `'repo/no-comments': 'error'` in `packages/oxlint-config/base.ts` and remove unnecessary comments (including JSDoc and narrating inline comments) across `apps/`, `packages/`, and `scripts/` so the monorepo passes lint cleanly.

## Context

- `add-no-comments-lint-rule` adds `repo/no-comments` to `packages/oxlint-config/plugins/repo.ts` and updates `.nitpick/rules/coding.md`.
- Current AST scan across `apps/`, `packages/` (excluding vendored `packages/herdr-genba-mod/src/modules/*/upstream/**`), and `scripts/` found 364 TS/JS comments across 431 files: 139 JSDoc blocks, 200 single/block comments, and 25 tooling directives.
- `packages/herdr-genba-mod/oxlint.config.ts` ignores `src/modules/*/upstream/**`.

## Requirements

- Change `'repo/no-comments'` from `'off'` to `'error'` in `packages/oxlint-config/base.ts`.
- Remove all JSDoc blocks and narrating, restating, or stale comments across `apps/`, `packages/`, and `scripts/*.mjs` (including port/type JSDocs in `packages/forge/src/types.ts`, `packages/line/src/manifest.ts`, `packages/runners/src/runner.port.ts`, `packages/cell/src/ports/*`, stale ESLint comment in `packages/prompt/vitest.config.ts`, and repeated test comments).
- Keep existing tooling directives (`@ts-expect-error`, `oxlint-disable-next-line`) unchanged.
- Only for genuinely non-obvious OS, runtime, security, or Forge CLI constraints that code/naming cannot express (e.g. `ETXTBSY`, `umask`, git `--` option injection, `/$bunfs/`, quadratic regex backtracking), keep the brief reason inside `// oxlint-disable-next-line repo/no-comments -- <why>`; delete everything else.
- Add one ADR entry in `.genba/memory/decisions/`.

## Unchanged

- Vendored files under `packages/herdr-genba-mod/src/modules/*/upstream/**`.
- Shebangs in `scripts/*.sh`.
- Runtime behaviour, public types, exports, and test assertions across all packages.

## Out of scope

- Refactoring code beyond small renames if needed to drop a comment.
- Editing markdown docs or `.genba/memory/` files other than adding the ADR entry.

## Done when

- [ ] `packages/oxlint-config/base.ts` sets `'repo/no-comments': 'error'`
- [ ] `bun run lint` passes with zero `repo/no-comments` violations
- [ ] Remaining `oxlint-disable-next-line repo/no-comments` lines are limited to genuine non-obvious platform/security constraints
- [ ] One ADR entry added in `.genba/memory/decisions/`
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
