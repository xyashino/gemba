---
scope: gemba
summary: Add packages/forge-control local ForgeControlPort adapter
why: Centralize TTL-cached forge reads and local human claim/unlock/rebase actions outside apps/gemba-core and packages/factory
date: 2027-01-02
sources:
  - packages/forge-control/src/forge-control.adapter.ts
  - packages/forge-control/src/ttl-cache.ts
  - packages/forge-control/src/repo-registry.ts
---

- Added `@repo/forge-control` implementing `ForgeControlPort` from `@repo/fleet`.
  - Uses per-repo TTL cache (default 30s) with single-flight deduplication and non-caching failures.
  - Excludes PR preview and in-app merge; injects `RebaseRunnerPort` instead of importing `@repo/cell` or `apps/`.
- Added `oxlint.config.ts` forbidding imports from `@repo/factory`, `@repo/cell`, and `@repo/gemba-core`.
- Handled partial failure recovery for `claimAndLabel` warnings, idempotent `unlockClaim` cleanup, and cache invalidation after mutations.
