---
title: "@repo/factory-client consumer migration and SSE id seq parsing"
summary: Cell, CLI, and Herdr mod use @repo/factory-client; loopback-api is deleted; snapshot uses one HTTP call; genba-client reads SSE seq from id headers with snapshot polling fallback
sources:
  - packages/cell/src/runtime/loop.ts
  - packages/cell/src/runtime/deps.ts
  - packages/cell/src/runtime/main.ts
  - apps/genba/src/cli/daemon-link.ts
  - apps/genba/src/cli/commands/snapshot.ts
  - apps/genba/src/cli/services/factory-queries.ts
  - apps/genba/src/standalone/local-api.ts
  - apps/genba/src/standalone/main.ts
  - apps/genba/src/__tests__/update.test.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/integration/genba-client.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/__tests__/genba-client.test.ts
  - .genba/memory/decisions/20261229-171752-repo-migrate-factory-client.md
paths:
  - packages/cell/src/runtime/**
  - apps/genba/src/cli/**
  - apps/genba/src/standalone/**
  - packages/herdr-genba-mod/src/modules/genba-dashboard/integration/genba-client.ts
verifiedAt: 1ef306f
---

# @repo/factory-client consumer migration and SSE id seq parsing

- `packages/cell/src/adapters/http/loopback-api.ts` and `packages/cell/src/ports/loopback-api.port.ts` deleted.
  - Cell runtime (`loop.ts`, `deps.ts`, `main.ts`) and `apps/genba/src/standalone/*` use `CellFactoryClient` / `createCellFactoryClient` and `@repo/factory-client/errors`.
  - CLI (`daemon-link.ts`, `commands/*`, `services/*`, `main.ts`) uses `CliFactoryClient` / `createCliFactoryClient` and `@repo/factory-client/errors`.
- `genba snapshot` makes 1 Factory call: `api.snapshot({ sinceSeq, statsSince })` (returns `{ unchanged: true, seq }` when unchanged). Local `activity` and best-effort `inbox` remain attached client-side. Supersedes the multi-call flow in [genba snapshot and events wait cursor contract](./20261228-164909-snapshot-and-events-wait.md).
- `genba-client.ts` (`packages/herdr-genba-mod`) dropped hand-rolled `parseSsePayload` and uses `createCliFactoryClient.events.stream`.
  - Fixes bug where `seq` was read from JSON `data.seq` instead of SSE `id: <seq>` header.
  - Wraps `fetch` to detect `response.ok && response.body === null` and fall back to polling `/api/v1/snapshot?sinceSeq=<n>`.
  - Captures raw `fetch` error message so `ApiUnreachableError` preserves the original reason via `onRecoverableError`.
  - `ApiError` with status `401` triggers `onRecoverableError('Unauthorized (401)')`.
- `createCliFactoryClient` validates replies against contracts; fake daemon endpoints in tests must return contract-shaped bodies (e.g. `{ code: 200 }` for `/shutdown`, `{ code: 200, desired, crashLoop, cells }` for `/cells/scale`).
- `orderDetailOf` in `apps/genba/src/cli/services/factory-queries.ts` normalizes `job.summary` to `string | null` when missing on `api.orders.get`.
- Decision: [Migrate cell, CLI, and Herdr mod to @repo/factory-client](../../decisions/20261229-171752-repo-migrate-factory-client.md).
