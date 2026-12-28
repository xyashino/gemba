---
scope: oxlint-config
summary: Add repo/no-comments rule (off) and update coding rule
why: Enforce zero-comment policy via lint while keeping CI green until cleanup order runs
date: 2026-12-28
sources:
  - packages/oxlint-config/plugins/repo.ts
  - packages/oxlint-config/base.ts
  - .nitpick/rules/coding.md
---

- Add `repo/no-comments` to `packages/oxlint-config/plugins/repo.ts` using `context.sourceCode.getAllComments()`
  - Flag all `Line` and `Block` comments including JSDoc
  - Allow `Shebang`, `@ts-expect-error`, `@ts-ignore`, `@ts-nocheck`, `/// <reference`
  - Allow `oxlint-disable*`, `oxlint-enable*`, `eslint-disable*`, `prettier-ignore`, `v8 ignore`, `c8 ignore`, `istanbul ignore`
- Register `'repo/no-comments': 'off'` in `packages/oxlint-config/base.ts` until `clean-code-comments` enables `'error'`
- Update `.nitpick/rules/coding.md` rule 2 to document `repo/no-comments` and `// oxlint-disable-next-line repo/no-comments -- <why>`, synced via `bun run nitpick:sync`
- Add unit tests and an `oxlint` CLI fixture test in `packages/oxlint-config/plugins/__tests__/repo.test.ts`
