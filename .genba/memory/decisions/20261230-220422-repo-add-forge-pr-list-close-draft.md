---
scope: repo
summary: Add listPrs, closePr, and setPrDraft to forge and cell port
why: Consumers need provider-agnostic PR listing, closing, and draft toggling on GitHub and GitLab
date: 2026-12-30
sources:
  - packages/forge/src/types.ts
  - packages/forge/src/client.ts
  - packages/forge/src/gh.ts
  - packages/forge/src/glab.ts
  - packages/cell/src/ports/forge.port.ts
  - packages/cell/src/adapters/forge/forge.ts
  - packages/cell/src/adapters/forge/secret-guard.ts
tags: [forge, cell, github, gitlab]
---

- Added `ForgePrSummary`, `ListPrsOptions`, `PrCloseOptions` and `listPrs`/`closePr`/`setPrDraft` on `RemoteForgeClient` and `ForgePort`.
- Guarded `closePr` and `setPrDraft` via `config.beforePublish` in `createForge` and scanned non-empty close comments in `guardedForge`.
- Implemented `gh pr list`/`close`/`ready` and `glab mr list`/`note`+`close`/`update --draft|--ready` with default `state: 'open'` and `limit: 100`.
- Updated `fake-forge.ts` and `issue-delivery.test.ts` stubs, plus unit tests in `gh.test.ts`, `glab.test.ts`, and `client.test.ts`.
