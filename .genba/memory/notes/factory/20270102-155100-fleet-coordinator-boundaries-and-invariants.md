---
title: "@repo/fleet coordinator boundaries and deduplication invariants"
summary: Hexagonal zero-Node-IO multi-VPS coordinator rules for canonical keys, delivered eviction, external PR filtering, and SSE/rollback handling
sources:
  - packages/fleet/package.json
  - packages/fleet/oxlint.config.ts
  - packages/fleet/src/domain/canonical-key.ts
  - packages/fleet/src/domain/fleet-state.ts
  - packages/fleet/src/domain/routing.ts
  - packages/fleet/src/ports/forge-control.port.ts
  - packages/fleet/src/ports/worker-transport.port.ts
  - packages/fleet/src/application/fleet-client.ts
  - packages/fleet/src/adapters/http-transport.adapter.ts
  - .genba/memory/decisions/20270102-154600-gemba-add-fleet-coordinator-package.md
paths:
  - packages/fleet/**
verifiedAt: 513fa60
---

See [Architecture](../../knowledge/architecture.md) and [fleet ADR](../../decisions/20270102-154600-gemba-add-fleet-coordinator-package.md).

## Boundaries

- `@repo/fleet` depends only on `@repo/contracts`, `@repo/factory-client`, `zod`.
- `packages/fleet/oxlint.config.ts` forbids `node:*`, `bun`, `bun:*`, `@repo/forge`, `@repo/factory`, `@repo/cell`, `@repo/gemba-core`.
- Subpath exports only (`./*` -> `./src/*.ts`); no barrel `index.ts`.
- `ForgeControlPort` has 6 ops (`listInbox`, `listOpenPrs`, `getChecks`, `rebasePr`, `claimAndLabel`, `unlockClaim`). No PR preview or in-app merge.

## Canonical Keys

- `normalizeRepoKey` maps SSH, HTTPS, and `ssh://` remotes to lowercase `host/owner/repo` without `.git` or trailing slashes; falls back to `local:<name>`.
- Keys scoped by `repoKey`: `<repoKey>#pr:<n>`, `<repoKey>#issue:<n>`, `<repoKey>#slug:<slug>`.
- `resolveCanonicalOrderKey` prefers `prNumber > 0`, then `issueNumber > 0`, then `slug`.

## Board Projection Invariants

- `openPrsLoaded === true`: only `state === 'open'` PRs enter `columns.delivered`. Worker `delivered` orders with `prNumber` absent from `openPrs` excluded from `columns.delivered` and emitted in `staleDelivered`.
- `openPrsLoaded === false`: falls back to worker `delivered` orders excluding `prOutcome` `'merged'` / `'closed'`.
- External PRs (`!pr.orderSlug && !matched`) excluded unless `includeExternalPrs: true`.
- Cross-worker dedup prefers matching `genba:host` claim host, then `STATUS_RANK` (`running > blocked > queued > delivered > merged/closed/cancelled`), then newer `updatedAt`.
- `filterFleetBoard` filters `awaiting`, all `columns`, `history`, `staleDelivered` by both `repoKey` and `machineId`; `awaiting` kept only when `machineId === 'all'`.
- `routeWorkerAction` throws `FleetRoutingError` (`worker_not_found`, `worker_disconnected`, `ambiguous_route`) when no unique live worker matches.

## Client Recovery Invariants

- `refreshWorker` is single-flight with `refreshQueued` follow-up and `150ms` default debounce for SSE bursts.
- After `refreshForge`, non-empty `staleDelivered` is grouped by `machineId::projectId` and sent to `client.orders.syncPrs` (defaults outcome to `'merged'` unless `resolveClosedPrOutcome` passed).
- `promoteIssue` claims forge lock before worker `orders.import`; on import failure attempts `unlockClaim`, returning `import_failed` with `lockRef`, `unlocked`, and `rollbackError`.
- Transient `listOpenPrs` failure keeps previous `openPrs` and sets `error` without clearing Delivered cards.
- Recoverable SSE errors (`ApiUnreachableError`, HTTP `401`) reconnect with exponential backoff (base `500ms`, max `10_000ms`, `5` attempts max); `401` exhaustion transitions to `needs_login`, unreachable exhaustion to `offline`.
