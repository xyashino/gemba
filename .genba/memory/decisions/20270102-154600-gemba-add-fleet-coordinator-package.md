---
scope: gemba/fleet
summary: Add pure hexagonal @repo/fleet coordinator package
why: Deduplicate multi-VPS worker snapshots with local forge state under canonical repo-scoped keys
date: 2027-01-02
tags: [fleet, architecture, multi-vps]
---

- Added `packages/fleet` (`@repo/fleet`) as a zero-Node-IO workspace package depending only on `@repo/contracts`, `@repo/factory-client`, and `zod`.
- Defined `ForgeControlPort` (inbox, openPrs, checks, rebasePr, claimAndLabel, unlockClaim) without PR preview or merge operations.
- Defined `WorkerTransportPort` and direct HTTP adapter `createHttpWorkerTransport` wrapping `createCliFactoryClient`.
- Normalized remotes to lowercase `host/owner/repo` keys (with `local:` fallback) and scoped PR/issue/slug keys by `repoKey`.
- Built pure `buildFleetBoard` and `filterFleetBoard` projections:
  - Enforces open-PR truth when `openPrsLoaded` is true, evicting stale delivered orders into `staleDelivered` for worker `sync-prs` propagation.
  - Excludes external non-Genba PRs by default unless `includeExternalPrs: true`.
  - Deduplicates across machines preferring matching `genba:host` claim host, then active status rank.
- Implemented `createFleetClient` with single-flight debounced SSE refreshes, bounded reconnect backoff, promote lock rollback on import failure, and isolated worker/forge error handling.
