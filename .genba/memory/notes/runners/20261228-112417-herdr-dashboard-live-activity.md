---
title: herdr dashboard live activity snapshot polling
summary: herdr exec() has no streaming callback, so dashboard Live tab polls watch --once --limit --json every 3s
paths:
  - apps/genba/src/cli/commands/watch-full.ts
  - apps/genba/src/cli/commands-registry.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/integration/repository.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/integration/mappers.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/main.ts
sources:
  - apps/genba/src/cli/commands/watch-full.ts
  - apps/genba/src/cli/commands-registry.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/integration/repository.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/integration/mappers.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/main.ts
  - .genba/memory/decisions/20261228-112200-genba-add-dashboard-live-activity.md
verifiedAt: 91dca9a
---

# herdr dashboard live activity snapshot polling

- `herdr` `exec()` resolves only on command exit (no streaming callback), so `genba-dashboard` cannot consume streaming `genba watch --json`.
- Use `genba watch --once [--limit <n>] [--cell <name>] [--order <slug>] [--json]` (`runWatchSnapshot` in `watch-full.ts`).
  - Reads existing cell timeline/crash logs via `timelineReader` and exits immediately.
  - Default limit `50`, valid range `1-500` (non-integer or out-of-range throws `CliError`).
  - Returns newest-first JSON array of `{ timestamp, kind, orderSlug?, cellId, stationId?, summary }`.
  - Rejects `--once` combined with `--full` or `--clear`, and rejects `--limit` without `--once`.
- `genba-dashboard` polls `getActivity()` every `3000ms` (`ACTIVITY_REFRESH_MS`) only while `state.tab === 'activity'` and no refresh, action (`busy`), or modal (`newOrderOpen`, `prPreview`) is open.
- `parseActivityEvents()` drops non-object entries and entries missing string `timestamp`, `kind`, or `cellId`; missing `summary` falls back to `kind`.
