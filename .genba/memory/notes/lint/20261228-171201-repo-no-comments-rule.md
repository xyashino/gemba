---
title: repo/no-comments Oxlint rule quirks
summary: sourceCode.getAllComments() behavior, triple-slash matching, suppression syntax, and current off status
sources:
  - packages/oxlint-config/plugins/repo.ts
  - packages/oxlint-config/base.ts
  - packages/oxlint-config/plugins/__tests__/repo.test.ts
paths:
  - packages/oxlint-config/**
verifiedAt: ffd3fd1
---

- `repo/no-comments` reads comments via `context.sourceCode?.getAllComments()` and reports each non-directive token at `loc: comment.loc`.
- In Oxlint 1.99.0, `getAllComments()` emits `Line`, `Block`, and `Shebang` tokens; native `// oxlint-disable-next-line repo/no-comments -- <why>` suppresses the next line.
- Triple-slash directives (`/// <reference ... />`) arrive as `Line` comments whose raw `value` starts with `/ <reference`; match against untrimmed `comment.value` (`/^\/\s*<reference\b/`).
- Allowed directives: `Shebang`, `@ts-expect-error`, `@ts-ignore`, `@ts-nocheck`, `/// <reference`, `oxlint-disable*`, `oxlint-enable*`, `eslint-disable*`, `prettier-ignore`, `v8 ignore`, `c8 ignore`, `istanbul ignore`.
- Currently registered `'repo/no-comments': 'off'` in `packages/oxlint-config/base.ts` until `clean-code-comments` flips it to `'error'`.
- CLI `--format json` reports violations with diagnostic code `repo(no-comments)` and line at `labels[0].span.line`.
- Related: [Oxlint config quirks](./20261227-171844-oxlint-config-quirks.md).
