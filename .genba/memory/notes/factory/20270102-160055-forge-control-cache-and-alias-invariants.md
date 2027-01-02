---
title: "@repo/forge-control cache, alias key, and recovery invariants"
summary: Single-flight TTL cache guards, canonical binding.repoKey tagging, Oxlint walls, and partial-failure recovery rules for ForgeControlPort
sources:
  - packages/forge-control/package.json
  - packages/forge-control/oxlint.config.ts
  - packages/forge-control/src/ttl-cache.ts
  - packages/forge-control/src/repo-registry.ts
  - packages/forge-control/src/forge-control.adapter.ts
  - packages/forge-control/src/types.ts
  - .genba/memory/decisions/20270102-155254-gemba-add-forge-control-package.md
paths:
  - packages/forge-control/**
verifiedAt: 9cd05eb
---

See [Architecture](../../knowledge/architecture.md), [fleet invariants](./20270102-155100-fleet-coordinator-boundaries-and-invariants.md), and [forge-control ADR](../../decisions/20270102-155254-gemba-add-forge-control-package.md).

## Boundaries

- Local Control Plane adapter implementing `ForgeControlPort` from `@repo/fleet`.
- `packages/forge-control/oxlint.config.ts` forbids `@repo/factory`, `@repo/cell`, and `@repo/gemba-core` (and subpaths).
- Subpath exports only (`./*` -> `./src/*.ts`); no barrel `index.ts`.
- No PR preview (`getPrView`) or in-app merge (`mergePr`). Rebase execution is injected via `RebaseRunnerPort`.

## Single-Flight TTL Cache Invariant

- Cache keys are `${repoKey}:${kind}` (`inbox` | `openPrs` | `checks`), default TTL `30_000ms`.
- Guard both `set(key, value)` and `inFlight.delete(key)` with `if (inFlight.get(key) === promise)`. Without this check, a stale in-flight load resolving after `invalidate`, `invalidateRepo`, `clear`, or `forceRefresh: true` overwrites the fresh/invalidated entry.
- Rejected loads are removed from `inFlight` (when still current) and never cached so retries run immediately.

## Canonical Repo Key & Alias Invariant

- Resolve caller `repoKey` via `requireBinding`; throw `UnknownRepoError` if unregistered.
- Use `binding.repoKey` (canonical normalized key) for cache keys, invalidations, AND `repoKey` fields on cached payloads (`listInbox`, `listOpenPrs`, `getChecks`). Using the caller alias leaks non-canonical keys from shared cache entries.
- `createRepoRegistry` indexes both canonical remote key and explicit `binding.repoKey` alias; `list()` deduplicates by canonical `binding.repoKey`, and `remove()` deletes all alias entries pointing to that canonical key.

## Action Recovery Invariants

- `claimAndLabel`: acquires remote lock first; returns `{ status: 'already_locked', lockRef }` without mutating labels on contention. When `acquired`, label failures go into `warnings[]`, `inbox` cache is invalidated, and `{ status: 'acquired', warnings }` is returned.
- `unlockClaim`: lock release errors and label-cleanup errors are collected into `warnings[]` best-effort, and `inbox` cache is still invalidated.
- `rebasePr`: delegates to `deps.rebaseRunner.runRebase`, then invalidates both `openPrs` and `checks`.
- `getChecks`: inspects only open PRs with non-null `orderSlug`; per-PR check fetch errors map to `state: 'unknown'` instead of failing the batch.
