---
scope: genba
summary: Add getPrDetails and mergePr to forge client
why: Expose PR metadata, diff, and merge operations across GitHub and GitLab adapters
date: 2026-12-27
sources:
  - packages/forge/src/types.ts
  - packages/forge/src/cli.ts
  - packages/forge/src/gh.ts
  - packages/forge/src/glab.ts
  - packages/forge/src/client.ts
---

- Added `PrMergeMethod`, `PrMergeOptions`, `PrFileStat`, `PrDetails`, and `getPrDetails` / `mergePr` to `RemoteForgeClient` in `packages/forge/src/types.ts`.
- Added `DIFF_BYTES_LIMIT` (200 KB) and UTF-8 boundary-safe `truncateDiff` helper in `packages/forge/src/cli.ts`.
- Implemented `getPrDetails` (`gh pr view --json` + `gh pr diff --color never`) and `mergePr` (`gh pr merge` defaulting to `--squash --delete-branch`) in `packages/forge/src/gh.ts`.
- Implemented `getPrDetails` (`glab mr view --output json` + `glab mr diff --color never` with unified diff stat parsing) and `mergePr` (`glab mr merge` defaulting to `--squash --remove-source-branch --yes`) in `packages/forge/src/glab.ts`.
- Wired `getPrDetails` and `mergePr` through `remoteAt(cwd)` in `packages/forge/src/client.ts`.
- Added unit tests covering success, invalid JSON, 200 KB diff truncation, merge options, and merge failure in `gh.test.ts`, `glab.test.ts`, and `client.test.ts`.
