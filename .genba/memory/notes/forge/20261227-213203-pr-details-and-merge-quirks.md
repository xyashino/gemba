---
title: Forge getPrDetails and mergePr quirks
summary: UTF-8 safe 200 KB diff truncation, glab diff-based stats, and merge flag differences
sources:
  - packages/forge/src/cli.ts
  - packages/forge/src/gh.ts
  - packages/forge/src/glab.ts
  - packages/forge/src/types.ts
paths:
  - packages/forge/src/**
verifiedAt: 8b24d15
---
# Forge `getPrDetails` and `mergePr` quirks

See [Forge Delivery and Safety](../../knowledge/forge-delivery-and-safety.md).

- `truncateDiff` (`packages/forge/src/cli.ts`) caps diffs at `DIFF_BYTES_LIMIT` (200 KB) and backs up over UTF-8 continuation bytes (`0x80` mask `0xc0`) so slices stay on code point boundaries.
- `glab mr view --output json` omits per-file line counts, so `glab.ts` runs `parseUnifiedDiffStats` on `glab mr diff --color never` before truncating.
- Both adapters default `mergePr` to `method: 'squash'` and `deleteBranch: true`.
- `gh pr merge` passes `--merge` | `--squash` | `--rebase` and optional `--delete-branch`.
- `glab mr merge` always passes `--yes`, uses `--remove-source-branch`, and omits the method flag for `'merge'`.
