---
title: herdr genba-dashboard FactoryEvent mapping and snapshot activity
summary: Snapshot API returns newest-first recentEvents filtered by projectId; dashboard maps FactoryEvent into ActivityEvent and preserves activity when omitted
sources:
  - packages/contracts/src/factory.contract.ts
  - packages/factory/src/application/ports/store.port.ts
  - packages/factory/src/adapters/sqlite/store.ts
  - packages/factory/src/application/procedures/factory/snapshot.procedure.ts
  - apps/genba-herdr/src/modules/genba-dashboard/domain/events.ts
  - apps/genba-herdr/src/modules/genba-dashboard/integration/mappers.ts
  - apps/genba-herdr/src/modules/genba-dashboard/integration/genba-client.ts
  - apps/genba-herdr/src/modules/genba-dashboard/integration/repository.ts
  - apps/genba-herdr/src/modules/genba-dashboard/core/actions/refresh.ts
  - apps/genba-herdr/src/modules/genba-dashboard/core/tunnel-events.ts
paths:
  - packages/contracts/src/factory.contract.ts
  - packages/factory/src/adapters/sqlite/store.ts
  - packages/factory/src/application/procedures/factory/snapshot.procedure.ts
  - apps/genba-herdr/src/modules/genba-dashboard/**
verifiedAt: 775406c
---

# herdr genba-dashboard FactoryEvent mapping and snapshot activity

See [decision](../../decisions/20261231-152500-genba-fix-herdr-live-tab-events.md), [snapshot API note](../factory/20261229-171350-snapshot-api-and-factory-client.md), and [live activity note](./20261228-112417-herdr-dashboard-live-activity.md).

- `GET /api/v1/snapshot` (`snapshotContract`) accepts optional `activityLimit` (`1..500`, default `100` via `SNAPSHOT_ACTIVITY_LIMIT_DEFAULT` / `SNAPSHOT_ACTIVITY_LIMIT_MAX`) and returns optional `activity: FactoryEvent[]` on full (`unchanged: false`) responses.
- `StorePort.recentEvents(limit, projectId?)` queries `events` ordered by `seq DESC`. When `projectId` is supplied, SQLite filters `json_extract(payload, '$.projectId')` to `NULL` or `projectId` so host-wide events (e.g. `cells`) stay visible without leaking other projects' order events.
- `toActivityEvent` accepts both `FactoryEvent` (`type`, `at`, `order`, `station`, `status`, `detail`) and legacy `ActivityEvent` (`kind`, `timestamp`, `orderSlug`, `cellId`, `stationId`, `summary`):
  - Maps `type -> kind`, `at -> timestamp`, `order -> orderSlug`, `station -> stationId`, `detail ?? status ?? kind -> summary`.
  - Extracts `cellId` from direct `payload.cellId`, else `/\bon\s+(cell[-_][a-z0-9_-]+)\b/i` in `detail`, else `'factory'`.
- `normalizeActivityEvents` delegates to `toActivityEvent` and stops at `ACTIVITY_LIMIT`.
- `parseSnapshot` omits `activity` when `raw.activity` is not an array. Both `refresh.ts` and `tunnel-events.ts` only replace `store.state.activity` when `parsed.activity !== undefined` so older daemons or snapshots without `activity` do not wipe streamed live events.
- `repository.ts` (`snapshotPathOf`) and `genba-client.ts` (snapshot fallback polling) forward `activityLimit`.
