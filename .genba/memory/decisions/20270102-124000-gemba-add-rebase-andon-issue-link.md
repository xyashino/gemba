---
scope: gemba/rebase
summary: Attach original order issue to conflicting rebase orders
why: Rebase andons opened separate issues instead of commenting on the order issue being rebased
date: 2027-01-02
tags: [rebase, andon, issue]
---

- Extend `TargetPr` in `apps/gemba-core/src/standalone/rebase-setup.ts` with optional `issueNumber` and `issueUrl`.
- Look up matching order by `prNumber` in `resolveTargets` even when rebasing by numeric PR target (best-effort when daemon is unavailable).
- Pass `issueNumber` and `issueUrl` into `conflictOrderOf` so `station-deliver` posts andons on the original order issue and falls back to a separate issue only when none exists.
- Add regression tests in `apps/gemba-core/src/__tests__/rebase.test.ts`.
