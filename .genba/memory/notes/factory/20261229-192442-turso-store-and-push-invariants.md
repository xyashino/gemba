---
title: Turso StorePort adapter, transaction rollback, and push invariants
summary: Async StorePort uses AsyncLocalStorage transactions in Turso, protocol-split libsql imports, env-var fallback to SQLite, and collision-free slug/(machine_id, local_job_id) push
sources:
  - packages/factory/src/application/ports/store.port.ts
  - packages/factory/src/adapters/turso/store.ts
  - packages/factory/src/adapters/turso/push.ts
  - packages/factory/src/bootstrap/transport.ts
  - packages/factory/src/db/migrations/0009_multi_vps_targeting.sql
  - apps/genba/src/standalone/store-push.ts
paths:
  - packages/factory/src/application/ports/store.port.ts
  - packages/factory/src/adapters/turso/**
  - packages/factory/src/bootstrap/transport.ts
  - packages/factory/src/db/migrations/0009_multi_vps_targeting.sql
  - apps/genba/src/standalone/store-push.ts
verifiedAt: a9b9202
---
# Turso StorePort adapter, transaction rollback, and push invariants

See [Order Lifecycle](../../knowledge/order-lifecycle.md), [Architecture](../../knowledge/architecture.md), and [ADR](../../decisions/20261229-190800-genba-add-pluggable-turso-store-port.md).

- `createTursoStore().transaction` must wrap work in `db.transaction(async (tx) => txStorage.run(tx, work))` with `AsyncLocalStorage<TursoExecutor>` and a serialized `txQueue`. Serializing with a promise queue alone gives no DB rollback on error (audit rejection). Nested calls reuse `txStorage.getStore()`.
- `openTursoClient` splits drivers by URL protocol: `/^(libsql|https?|wss?):/` imports `@libsql/client/web` with `drizzle-orm/libsql/web`; local paths dynamically import `@libsql/client` and `drizzle-orm/libsql` via string-specifier constants.
- `createConfiguredStore` reads `GENBA_DB_URL` and `GENBA_DB_TOKEN` from env only (never `.genba/config.json`). When `store.adapter === 'turso'` and either var is missing, it logs a warning and falls back to `createSqliteStore(dbPath)`. `GENBA_MACHINE_ID` defaults to `os.hostname()`.
- `claimNextJob(machineId)` matches only queued orders where `target_machine_id IS NULL` (when `machineId === null`) or `target_machine_id IS NULL OR target_machine_id = machineId`.
- `pushLocalStoreToTurso` (`genba store push [--json]`) is one-shot and idempotent: orders dedupe on `orders.slug` with `ON CONFLICT DO NOTHING`, steps map by `(orderId, stationId)` then `id`, and jobs namespace id as `${machineId}:${localJobId}` with `ON CONFLICT DO NOTHING` on `(machine_id, local_job_id)`. Local secrets/tokens are never pushed.
