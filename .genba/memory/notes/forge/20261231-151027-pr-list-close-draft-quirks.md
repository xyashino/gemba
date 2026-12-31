---
title: Forge listPrs, closePr, and setPrDraft quirks
summary: gh vs glab flags for PR/MR listing, close comments, draft toggling, and fake-forge flag registration
sources:
  - packages/forge/src/gh.ts
  - packages/forge/src/glab.ts
  - packages/forge/src/client.ts
  - packages/forge/src/types.ts
  - packages/cell/src/adapters/forge/secret-guard.ts
  - packages/cell/src/__tests__/support/fake-forge.ts
paths:
  - packages/forge/src/**
  - packages/cell/src/adapters/forge/**
  - packages/cell/src/__tests__/support/fake-forge.ts
verifiedAt: 36ede19
---
# Forge `listPrs`, `closePr`, and `setPrDraft` quirks

See [Forge Delivery and Safety](../../knowledge/forge-delivery-and-safety.md) and [pr-details-and-merge-quirks](./20261227-213203-pr-details-and-merge-quirks.md).

- Both adapters default `listPrs` to `state: 'open'` and `limit: 100`, returning `[]` without invoking the CLI when `limit <= 0`.
- `gh pr list` passes `--state <state> [--base <branch>] --limit <n> --json ...`; `glab mr list` omits the state flag for `open`, uses `--closed` / `--merged` / `--all`, passes `--target-branch <branch>`, and paginates `--page`/`--per-page` (capped at `100`).
- `gh pr close` passes `bodyArgs('--comment', comment)` when trimmed comment is non-empty; `glab` posts `glab mr note <n> --message <comment>` first and aborts before `glab mr close` if the note fails.
- `gh pr ready <n>` marks ready and `--undo` marks draft; `glab mr update <n>` passes `--draft` or `--ready` with `--yes`.
- `closePr` and `setPrDraft` run `config.beforePublish` before any CLI call; `guardedForge` secret-scans `options?.comment` on `closePr`.
- `packages/cell/src/__tests__/support/fake-forge.ts` validates flags strictly via `SPECS`, so new forge commands/flags must be registered there alongside consumer `ForgePort` stubs.
