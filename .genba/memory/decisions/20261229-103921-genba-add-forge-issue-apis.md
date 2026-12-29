---
scope: genba/forge
summary: Add issue read, create, comment, and label APIs to @repo/forge
why: Enable storing and managing Genba work orders as GitHub and GitLab issues through ForgePort
date: 2026-12-29
sources:
  - packages/forge/src/types.ts
  - packages/forge/src/client.ts
  - packages/forge/src/gh.ts
  - packages/forge/src/glab.ts
  - packages/cell/src/ports/forge.port.ts
  - packages/cell/src/adapters/forge/forge.ts
  - packages/cell/src/adapters/forge/secret-guard.ts
tags: [forge, issues, github, gitlab]
---

- Added `IssueState`, `ForgeIssue`, `ListIssuesOptions`, `CreateIssueSpec`, and `SetIssueLabelsSpec` to `packages/forge/src/types.ts`.
- Added `listIssues`, `getIssue`, `createIssue`, `commentIssue`, and `setIssueLabels` to `RemoteForgeClient`, `createForge`, `ForgePort`, `createForgeRouter`, and `guardedForge`.
- Implemented `gh` adapter methods with `gh issue list/view/create/comment`, `gh label create --force`, and `gh api` POST/DELETE label updates ignoring 404.
- Implemented `glab` adapter methods with paginated `glab issue list`, `glab issue view/create/note`, `work_items` URL parsing, and shared `updateLabels` helper for `mr`/`issue update`.
- Applied `beforePublish` hook, `guardedForge` secret scanning, and `redact` stderr scrubbing to `createIssue` and `commentIssue`.
- Kept label creation/update failures non-fatal by returning warning strings instead of throwing.
