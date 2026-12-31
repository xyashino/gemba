---
scope: genba/orders
summary: Add atomic git claim locks and orthogonal host labels
why: Prevent multi-VPS double-queuing without a central lock DB
date: 2026-12-31
sources:
  - packages/forge/src/git.ts
  - packages/line/src/claim-labels.ts
  - packages/cell/src/runtime/station-deliver.ts
  - apps/genba-core/src/cli/services/issue-orders-sync.ts
  - apps/genba-core/src/cli/commands/plans.ts
tags: [locks, multi-vps, labels, plans]
---

- added acquireRemoteLock, releaseRemoteLock, and listRemoteLocks in @repo/forge using unique commit-tree commits pushed non-forced to refs/genba/locks/*
  - unique lock commits guarantee remote receive-pack rejects concurrent races even when both hosts start from the same baseSha
- added shared label and host slug helpers in packages/line/src/claim-labels.ts for genba:queued|running|blocked|delivered, genba:host:<hostname>, and genba:plan:<planId>
  - status transitions swap only status labels while preserving genba:host:* and genba:plan:*
- updated issue-orders-sync and issue-poller to skip foreign-host or active issues, acquire order/plan lock refs, roll back locks on enqueue failure, and hold locks on label failure
- added gc plan import, gc plan unlock, and gc order unlock, plus cancel/delivery lock cleanup (plan lock releases once all open plan issues are delivered)
- extended gc order inbox --json items with host, planId, and statusLabel
