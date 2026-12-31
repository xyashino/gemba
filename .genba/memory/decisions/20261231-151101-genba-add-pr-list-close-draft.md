---
scope: genba/cli
summary: Add pr list, close, draft CLI commands and numeric pr view
why: Expose forge PR management commands for CLI and dashboard workflows without requiring daemon for external PR reads or list fallback
date: 2026-12-31
sources:
  - apps/genba-core/src/cli/commands/pr.ts
  - apps/genba-core/src/cli/commands-registry.ts
  - apps/genba-core/src/cli/daemon-link.ts
  - packages/factory/src/application/procedures/orders/sync-prs.procedure.ts
---

- Add `pr list [--base <branch>] [--state open|closed|merged|all] [--project <id>] [--json]`
  - Defaults `--base` to `manifest.git.baseBranch` and `--state` to `open`
  - Enriches entries with `orderSlug` and `orderStatus` when daemon runs, else nulls
  - Validates `--state` before calling forge and prints `[]` or `no PRs found` when empty
- Add `pr close <slug|pr-number> [--reason <text>] [--project <id>] [--json]`
  - Passes `--reason` as remote close comment
  - Calls `api.orders.syncPrs` only for linked `delivered` orders and skips non-delivered
  - Throws `CliError` with `gc pr sync` hint if remote close succeeds but sync fails
- Add `pr draft <slug|pr-number> [--ready] [--project <id>] [--json]`
  - Defaults to drafting (`isDraft: true`); `--ready` unblocks (`isDraft: false`)
- Update `pr view <slug|pr-number>` to resolve numeric PRs directly via `forge.getPrDetails` without requiring daemon
  - Returns `slug: null` and `evidenceFiles: []` for numeric targets
- Keep `pr merge` delivered-order guard and `packages/herdr-genba-mod` untouched
