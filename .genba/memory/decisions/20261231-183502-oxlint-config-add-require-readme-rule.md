---
scope: oxlint-config
summary: Add repo/require-readme rule and workspace READMEs
why: Enforce non-empty README.md in every package via Oxlint during lint
date: 2026-12-31
tags: [oxlint, docs, readme]
---

- Added `repo/require-readme` to `packages/oxlint-config/plugins/repo.ts` and enabled it as `error` in `packages/oxlint-config/base.ts`.
- Rule walks up from `context.filename` to the nearest `package.json`, caches validity per package dir, ignores files outside packages, and reports once per package.
- Rejects missing, empty, or whitespace-only `README.md`.
- Added unit tests in `packages/oxlint-config/plugins/__tests__/repo.test.ts` covering valid, missing (deduped), empty/whitespace, and outside-package cases.
- Added concise, factual `README.md` to all 15 missing workspaces under `apps/*` and `packages/*`.
- Kept `packages/nitpick` unchanged so governance checks stay separate from codebase lint rules.
