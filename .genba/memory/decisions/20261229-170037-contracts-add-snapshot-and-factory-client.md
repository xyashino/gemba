---
scope: contracts/factory-client
summary: Add event/snapshot contracts, snapshot API, and factory-client
why: Share typed Factory event and HTTP/SSE contracts across CLI, UI, and Cell without Node IO
date: 2026-12-29
sources:
  - packages/contracts/src/events.contract.ts
  - packages/contracts/src/factory.contract.ts
  - packages/factory/src/application/procedures/factory/snapshot.procedure.ts
  - packages/factory-client/src/cli-client.ts
  - packages/factory-client/src/cell-client.ts
tags: [contracts, factory, sse, snapshot, client]
---

- Added `factoryEventSchema`, `sseEventFrameSchema`, and optional `factoryId` in `packages/contracts/src/events.contract.ts`
- Added `snapshotQuerySchema` and discriminated `snapshotContract` (`unchanged: true | false`) in `packages/contracts/src/factory.contract.ts`
- Implemented `GET /api/v1/snapshot` returning `{ code: 200, unchanged: true, seq }` when `sinceSeq` matches `latestEventSeq()` without querying orders, incidents, or stats
- Re-exported `FactoryEvent` in `packages/factory/src/application/core/context.ts` from `@repo/contracts/events.contract`
- Added zero-Node-IO `@repo/factory-client` depending only on `@repo/contracts` and `zod` with `oxlint` import walls forbidding `node:*`, `bun`, `bun:*`, and runtime packages
- Used subpath exports (`./*`) instead of barrel `src/index.ts` to satisfy `repo/no-barrel-exports`
- Omitted `heartbeat` from `createCellFactoryClient` because no heartbeat route or contract exists in `packages/factory`
