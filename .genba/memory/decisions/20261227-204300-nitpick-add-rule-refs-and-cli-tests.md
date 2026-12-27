---
scope: nitpick
summary: Add rule-scoped refs, group refs, optional importance, and CLI tests
why: Shrink always-loaded decision-log and rich-commit rules via on-demand templates, improve config ergonomics, and test compiled binaries
date: 2026-12-27
tags: [nitpick, templates, testing]
---

- Added `RefSource` (`string | { file, listed?, inputs? }`) and per-rule `refs` support in `packages/nitpick/src/config.ts` and `docs.ts`
- Split `decision-log` and `rich-commit` into concise rules linking to unlisted `decision-log-template.md` and `rich-commit-template.md` references
- Widened `config()` `ref(...)` typing and resolution to include rule group names (`rules/<group>.md`)
- Made `RuleUnit.importance` optional while preserving existing `(A/O/D/I)` rendering when set
- Added end-to-end binary tests in `cli.test.ts` and `statusline-bin.test.ts` and unit tests in `rule-refs.test.ts`
