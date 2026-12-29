---
scope: genba
summary: Add opt-in daemon issue poller and issue-order docs
why: Keep forge polling out of packages/factory while syncing labeled issues on a schedule and documenting issue-backed orders
date: 2026-12-29
sources:
  - packages/factory/src/start.ts
  - apps/genba/src/bin.ts
  - apps/genba/src/cli/services/issue-orders-sync.ts
  - apps/genba/src/cli/services/issue-poller.ts
  - .nitpick/skills/create-order/SKILL.md
tags: [orders, forge, daemon, docs]
---

- Added optional `onStarted` lifecycle hook on `FactoryOptions` in `packages/factory/src/start.ts` returning a stop callback invoked on `POST /shutdown`, `SIGINT`, and `SIGTERM`
- Extracted shared issue sync helpers into `apps/genba/src/cli/services/issue-orders-sync.ts` and reused them in `apps/genba/src/cli/commands/orders.ts`
- Added `startIssuePoller` and `startDaemonIssuePoller` in `apps/genba/src/cli/services/issue-poller.ts`, wired into `apps/genba/src/bin.ts` `__daemon` branch
  - Disabled when `manifest.orders.pollIntervalSeconds === 0`
  - Skips overlapping ticks while a sync is in flight and logs warnings on failure before retrying next interval
- Updated `.nitpick/skills/create-order/` (synced via `bun run nitpick:sync`), `README.md`, and `docs/README.md` for issue-backed orders and `orders` config options
