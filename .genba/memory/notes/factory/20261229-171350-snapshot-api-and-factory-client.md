---
title: snapshot API, typed event contracts, and factory-client
summary: GET /api/v1/snapshot returns discriminated unchanged/full reply; factoryEventSchema lives in @repo/contracts; @repo/factory-client is zero-Node-IO with subpath exports
paths:
  - packages/contracts/src/events.contract.ts
  - packages/contracts/src/factory.contract.ts
  - packages/factory/src/application/core/context.ts
  - packages/factory/src/application/procedures/factory/snapshot.procedure.ts
  - packages/factory/src/adapters/hono/routes/factory.route.ts
  - packages/factory-client/**
sources:
  - packages/contracts/src/events.contract.ts
  - packages/contracts/src/factory.contract.ts
  - packages/factory/src/application/core/context.ts
  - packages/factory/src/application/procedures/factory/snapshot.procedure.ts
  - packages/factory/src/adapters/hono/routes/factory.route.ts
  - packages/factory-client/package.json
  - packages/factory-client/oxlint.config.ts
  - packages/factory-client/src/sse.ts
  - packages/factory-client/src/cli-client.ts
  - packages/factory-client/src/cell-client.ts
  - packages/factory-client/src/transport.ts
  - packages/factory-client/src/errors.ts
  - .genba/memory/decisions/20261229-170037-contracts-add-snapshot-and-factory-client.md
verifiedAt: a3fba28
---

# snapshot API, typed event contracts, and factory-client

- `packages/contracts/src/events.contract.ts` defines `factoryEventTypeSchema` (`order`, `job_started`, `job_finished`, `job_requeued`, `incident`, `cells`, `agent`), `factoryEventSchema` (optional `factoryId`), and `sseEventFrameSchema` (optional non-negative int `seq`, validated `data`). `packages/factory/src/application/core/context.ts` re-exports `FactoryEvent`.
- `GET /api/v1/snapshot` (`snapshotContract` in `packages/contracts/src/factory.contract.ts`, `snapshot.procedure.ts`) returns a discriminated union on `unchanged`:
  - When `sinceSeq === ctx.store.latestEventSeq()`, returns `{ code: 200, unchanged: true, seq }` without querying orders, incidents, or stats.
  - Otherwise validates optional `statsSince` via `parseSince` (400 `BadRequest` on invalid value) and returns `{ code: 200, unchanged: false, seq, health, orders, incidents, stats }` with open incidents (`resolvedAt === null`) and computed `waitingOn`.
  - `snapshotQuerySchema.sinceSeq` accepts non-negative safe integer or digits-only string; rejects empty, negative, float, and non-numeric strings with 400.
- `packages/factory-client` (`@repo/factory-client`) depends only on `@repo/contracts` and `zod`:
  - `oxlint.config.ts` forbids `node:*`, `bun`, `bun:*`, `@repo/factory/**`, `@repo/cell/**`, `@repo/os-kit/**`, `@repo/forge/**` so it bundles in Bun, Node, browsers, and Herdr.
  - Uses subpath exports (`"./*": "./src/*.ts"`) with no `src/index.ts` barrel (`repo/no-barrel-exports`).
  - `framesOf(body)` parses SSE `id:` and multi-line `data:` lines (CRLF, comments, trailing buffered frame), omits `seq` for missing/non-numeric/unsafe ids, and validates JSON payloads against `factoryEventSchema`.
  - `createTransport` maps fetch failures to `ApiUnreachableError`, non-OK responses to `ApiError(status, type, message)` (falling back to `'unknown'` on non-JSON bodies), and defaults timeout to `120_000ms`.
  - `createCliFactoryClient.events.stream(signal, { since? })` suppresses errors only when `signal.aborted` is true.
  - `createCellFactoryClient` exposes `claim`, `trackRunner`, `recordEvent`, and `completeJob`; `heartbeat` is omitted because no heartbeat route or contract exists in `packages/factory`.
- Related: [genba snapshot and events wait cursor contract](./20261228-164909-snapshot-and-events-wait.md) and [decision](../../decisions/20261229-170037-contracts-add-snapshot-and-factory-client.md).
