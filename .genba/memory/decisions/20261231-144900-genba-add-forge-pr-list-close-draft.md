---
scope: genba/forge
summary: Add listPrs, closePr, and setPrDraft to forge and ForgePort
why: Support listing open PRs/MRs by base branch, closing with optional comment, and toggling draft state on GitHub and GitLab behind the existing forge boundary
date: 2026-12-31
sources:
  - packages/forge/src/types.ts
  - packages/forge/src/client.ts
  - packages/forge/src/gh.ts
  - packages/forge/src/glab.ts
  - packages/cell/src/ports/forge.port.ts
  - packages/cell/src/adapters/forge/forge.ts
  - packages/cell/src/adapters/forge/secret-guard.ts
tags:
  - forge
  - github
  - gitlab
---

- Added `ForgePrSummary`, `ListPrsOptions`, and `PrCloseOptions` in `packages/forge/src/types.ts` and re-exported them from `packages/cell/src/ports/forge.port.ts`.
- Added `listPrs`, `closePr`, and `setPrDraft` to `RemoteForgeClient`, `ForgePort`, `createForge`, `createForgeRouter`, and `guardedForge`.
- Implemented `gh` adapter: `pr list --state/--base/--limit --json`, `pr close` with optional `--comment`, and `pr ready [--undo]`.
- Implemented `glab` adapter: paginated `mr list` with `--target-branch` and state flags, `mr note` before `mr close` when comment is non-empty, and `mr update --draft/--ready --yes`.
- Guarded `closePr` and `setPrDraft` with `config.beforePublish` in `client.ts` and secret-scanned `closePr` comment in `guardedForge`.
- Defaulted `listPrs` `state` to `'open'` and `limit` to `100` (returns `[]` when `limit <= 0`).
- Updated `fake-forge.ts` and consumer `ForgePort` test stubs to implement the three new methods.
