---
title: Add getPrDetails and mergePr to forge client
line: standard
type: feat
priority: high
plan: genba-dashboard-controls
---

## Objective

Add `getPrDetails` and `mergePr` methods to `RemoteForgeClient` so Genba can inspect PR diffs/metadata and merge PRs across both GitHub and GitLab.

## Context

- `packages/forge/src/types.ts` defines `RemoteForgeClient` with `publishPr`, `upsertIssue`, `getPrStatus`, `getPrInfo`, `getPrChecks`, and `checkAuth`.
- `packages/forge/src/gh.ts` implements `createGhClient` via `gh`.
- `packages/forge/src/glab.ts` implements `createGlabClient` via `glab`.
- `packages/forge/src/client.ts` wires `RemoteForgeClient` methods in `createForge`.

## Verify first

- Check `packages/forge/src/__tests__/` for existing test harness and mock `ProcessPort` helpers.
- Confirm exact `gh pr view --json` fields supported (e.g. `title,body,state,isDraft,mergeable,headRefName,baseRefName,additions,deletions,files,url,number`) and `gh pr diff` / `glab mr view` / `glab mr diff` flags.

## Open decisions

- Default merge method when omitted | Default: `squash`.
- Default `deleteBranch` when omitted | Default: `true`.
- Large diff truncation limit | Default: cap returned diff string at 200 KB with a `diffTruncated: boolean` flag.

## Out of scope

- CLI commands (`apps/genba`) or Factory API changes.
- Dashboard UI changes (`packages/herdr-genba-mod`).

## Done when

- [ ] `packages/forge/src/types.ts` exports `PrMergeMethod` (`'merge' | 'squash' | 'rebase'`), `PrMergeOptions`, `PrFileStat`, `PrDetails`, and adds `getPrDetails(cwd, prNumber)` and `mergePr(cwd, prNumber, options?)` to `RemoteForgeClient`.
- [ ] `packages/forge/src/gh.ts` implements `getPrDetails` (metadata, changed files, diff) and `mergePr` (`gh pr merge` with method and optional `--delete-branch`).
- [ ] `packages/forge/src/glab.ts` implements `getPrDetails` and `mergePr` (`glab mr merge` with squash/rebase and optional `--remove-source-branch`).
- [ ] `packages/forge/src/client.ts` delegates `getPrDetails` and `mergePr` through `remoteAt(cwd)`.
- [ ] Tests cover both GitHub and GitLab adapters (success, merge failure, invalid JSON, diff truncation) through the public interface.
- [ ] `bun run test` passes
- [ ] `bun run lint` passes
- [ ] `bun run check-types` passes
- [ ] `bun run format:check` passes
