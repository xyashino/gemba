---
scope: genba
summary: Add async StorePort with Turso adapter and multi-VPS targeting
why: Support optional shared Turso store across VPSs without blocking local SQLite default
date: 2026-12-29
tags: [factory, sqlite, turso, multi-vps, telemetry]
---

- Converted `StorePort` in `packages/factory` to async `Promise<...>` contract with `claimNextJob(machineId)` and `getStats()`
- Added `target_machine_id` to `orders` and `machine_id`, `local_job_id`, `tokens_used` to `jobs` via migration `0008_multi_vps_targeting.sql`
- Added `store.adapter` (`'local' | 'turso'`, default `'local'`) to repo manifest while keeping credentials and machine id in env vars
- Implemented `createTursoStore` using `@libsql/client` and `drizzle-orm/libsql`, with warning fallback to local SQLite when env vars are missing
- Added `TelemetrySink` (`onJobFinished`) with noop default invoked on job completion and failure with `durationMs` and `tokensUsed`
- Extended `GET /api/v1/stats` with `totals.avgDurationMs` and `byMachine` breakdown
- Added `genba store push [--json]` via `apps/genba/src/standalone/store-push.ts` and `packages/factory/src/adapters/turso/push.ts`
  - Deduplicates orders by `slug` and namespaces jobs by `(machine_id, local_job_id)` with `ON CONFLICT DO NOTHING`
  - Never syncs API keys, tokens, or local secrets
