---
title: herdr global Queue Kanban, remote-URL picker, and cross-machine promotion
summary: Global Queue merges pool orders with knownHosts, matches target projectId by normalized remote URL, labels with target host, and reuses held git locks on retry after partial import failure
sources:
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/store.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/domain/board.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/domain/remote-url.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/actions/promote.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/integration/mappers.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/integration/repository.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/queue-view.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/queue/awaiting-column.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/queue/inbox-detail.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/queue/machine-picker-modal.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/queue/order-card.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/tabs.ts
  - .genba/memory/decisions/20270102-125000-gemba-unify-global-queue-board.md
paths:
  - apps/gemba-herdr/src/modules/gemba-dashboard/**
verifiedAt: 0e2b632
---

# herdr global Queue Kanban, remote-URL picker, and cross-machine promotion

- **Global Queue merge & `knownHosts`** (`core/store.ts`, `domain/board.ts`, `presentation/queue-view.ts`, `presentation/tabs.ts`):
  - `allOrders` attaches `machineId`, `machineLabel`, and `projectName` (falling back to matched `project.name ?? order.projectId ?? null`) across `orderedMachines`.
  - `buildBoardColumns` accepts optional `knownHosts`: when provided, issue hosts matching any connected pool host are treated as non-foreign (`isForeignIssue: false`) so remote VPS orders render live telemetry without foreign-host lockouts.
  - Board deduplication keys use `${machineId}:${slug}` when `machineId` is set (else `slug`). Local orders whose `issueNumber` is absent from `inboxByIssue` also merge into `queued`/`running`/`blocked`.
  - Non-external cards in `order-card.ts` render a `machine / repo` badge; `queue-view.ts` filters via `filterBoardOrders` and `availableRepoFilters`.
- **Remote-URL matching & eligibility** (`domain/remote-url.ts`, `integration/mappers.ts`):
  - `normalizeRemoteUrl` lowercases host/path and strips scheme, userinfo, slashes, and trailing `.git` for SCP and URL remotes.
  - `matchProjectByRemoteUrl` matches `project.remoteUrl` or `configJson.{remoteUrl,gitRemote,originUrl,repoUrl}` (never local `cwd`). `normalizeProjects` keeps `configJson` and extracts `remoteUrl` from `raw.remoteUrl`, `configJson.remoteUrl`, or `configJson.gitRemote`.
  - `machineEligibilityOf` checks in order: `!localRepoAvailable` (`repo not cloned locally`), `machine_offline` (`offline`), `no_daemon`, `needs_login`, non-`live` connection state, and unmatched project (`repo not registered`). Local single-project fallback applies only when `session.kind === 'local'`, `projects.length === 1`, and that project has no configured remote URL.
- **Local git/forge + remote HTTP import** (`integration/repository.ts`, `core/actions/promote.ts`):
  - `createDashboardRepository` accepts `execLocal` (defaults to `execTarget`) so `getLocalRemoteUrl`, `acquireRemoteLock`, `releaseRemoteLock`, and `setIssueLabels` stay local while `POST /api/v1/orders/import` sends to the chosen `machineId` via `client.send`.
  - Labels apply `genba:queued` + `genba:host:<normalizeHost(target.host)>` (always target machine's host, never local host) plus `genba:plan:<planId>` when set, removing `genba:running`, `genba:blocked`, `genba:delivered`.
- **Retry lock-reuse pitfall** (`core/actions/promote.ts`, `presentation/queue/machine-picker-modal.ts`):
  - When `acquireRemoteLock` succeeds and `POST /api/v1/orders/import` fails, `store.state.promotionError` retains `{ machineId, host, lockRefs, request, remoteUrl }`.
  - On retry for matching `(machineId, request)`, `promoteToMachine` must reuse `previousError.lockRefs` instead of re-acquiring (re-acquiring hits `already_locked`, clears `acquiredLocks`, and drops `promotionError`). Keep `promotionError` populated on repeated failures so Retry and Unlock stay available.
  - `unlockFailedPromotion` deletes held refs (ignoring `remote ref does not exist`) and best-effort removes `genba:queued` and `genba:host:<pending.host>`.
- **Multi-machine Awaiting guard** (`presentation/queue/awaiting-column.ts`): `Add all` is hidden when `facade.allMachines().length > 1` so issues are never bulk-queued onto an ambiguous machine.
- **Related**: [multi-machine pool invariants](./20270102-123912-herdr-multi-machine-pool.md), [Overall tab invariants](./20270102-124730-herdr-overall-tab-and-machine-controls.md), [multi-VPS claim locks](../factory/20261231-014649-multi-vps-claim-locks-and-labels.md), and [decision](../../decisions/20270102-125000-gemba-unify-global-queue-board.md).
