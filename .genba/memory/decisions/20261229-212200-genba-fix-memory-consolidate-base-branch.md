---
scope: genba
summary: Pass bare base branch when delivering memory consolidation
why: gh pr create rejected origin/main with Base ref must be a branch
date: 2026-12-29
sources: [apps/genba/src/standalone/memory-consolidate.ts]
tags: [genba, memory, pr]
---

- Keep `origin/main` from `resolveBaseRef` for `consolidationPlanOf` and the order body
- Pass `options.base ?? manifest.git.baseBranch` to `submitAndFollowOrder` so `worktree.ts` and `gh pr create --base` receive a bare branch name
- Add regression test covering omitted `--base` when `git.baseRef` returns `origin/main`
