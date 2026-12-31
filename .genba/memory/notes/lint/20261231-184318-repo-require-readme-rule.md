---
title: repo/require-readme Oxlint rule
summary: Walks up to nearest package.json, requires non-empty README.md, caches checks and reports once per package
sources:
  - packages/oxlint-config/plugins/repo.ts
  - packages/oxlint-config/base.ts
  - packages/oxlint-config/plugins/__tests__/repo.test.ts
paths:
  - packages/oxlint-config/**
  - apps/*/README.md
  - packages/*/README.md
verifiedAt: c6cd35f
---

- `repo/require-readme` is enabled as `'error'` in `packages/oxlint-config/base.ts`; README enforcement lives in Oxlint, not `packages/nitpick` (`nitpick:check`).
- Walks up from `dirname(resolve(context.filename))` via `findNearestFile(startDir, 'package.json')`; ignores files outside any `package.json` or without `context.filename`.
- Checks `README.md` exists and `readFileSync(readmePath, 'utf8').trim().length > 0`; empty or whitespace-only files fail.
- Module-level `readmeCheckCache` caches validity per package dir and `reportedMissingReadmeDirs` deduplicates errors to one report per package dir per process.
- Related: [Oxlint config quirks](./20261227-171844-oxlint-config-quirks.md), [repo/no-comments rule](./20261228-171201-repo-no-comments-rule.md).
