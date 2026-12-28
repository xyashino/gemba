---
title: genba snapshot and events wait cursor contract
summary: health exposes eventSeq cursor; snapshot aggregates local state with zero forge calls; events wait long-polls SSE with 50ms coalescing
paths:
  - packages/contracts/src/factory.contract.ts
  - packages/factory/src/application/ports/store.port.ts
  - packages/factory/src/adapters/sqlite/store.ts
  - packages/factory/src/application/procedures/factory/health.procedure.ts
  - packages/cell/src/ports/loopback-api.port.ts
  - packages/cell/src/adapters/http/loopback-api.ts
  - apps/genba/src/cli/commands/snapshot.ts
  - apps/genba/src/cli/commands/events.ts
  - apps/genba/src/cli/commands-registry.ts
sources:
  - packages/contracts/src/factory.contract.ts
  - packages/factory/src/application/ports/store.port.ts
  - packages/factory/src/adapters/sqlite/store.ts
  - packages/factory/src/application/procedures/factory/health.procedure.ts
  - packages/cell/src/ports/loopback-api.port.ts
  - packages/cell/src/adapters/http/loopback-api.ts
  - apps/genba/src/cli/commands/snapshot.ts
  - apps/genba/src/cli/commands/events.ts
  - apps/genba/src/cli/commands-registry.ts
  - .genba/memory/decisions/20261228-163336-genba-add-snapshot-and-events-wait.md
verifiedAt: 1e990de
---

# genba snapshot and events wait cursor contract

- `StorePort.latestEventSeq()` queries latest `events.seq` DESC limit 1 (`0` when empty). `GET /api/v1/health` returns `eventSeq` via `countSchema` (`>= 0` int).
- `LoopbackApiPort` adds `eventStream(signal, { since? })` yielding `{ seq?, data }` from `GET /events?since=<n>`.
  - `seq` is omitted when SSE `id:` is missing, non-numeric, or unsafe integer.
  - `events(signal)` wraps `eventStream(signal)` and yields only `frame.data` for existing callers.
- `genba snapshot [--since-seq <n>] [--stats-since <iso|duration>] [--activity-limit <n>] [--json]`:
  - Requires running daemon (`requireDaemon`); zero forge calls; CI `checks` excluded by design.
  - When `--since-seq` matches `health.eventSeq`, outputs `{ unchanged: true, seq }` without querying orders, incidents, stats, or inbox.
  - Returns `{ version, seq, health, queue, inbox, incidents, stats, activity }`. `inbox` is best-effort (`null` on error); `activity` falls back to `[]` if `repoRoot` fails.
  - `--activity-limit` defaults to `50` and validates `1..500`.
- `genba events wait [--since <n>] [--timeout <ms>] [--max <n>] [--json]`:
  - Defaults: `--since` = `health.eventSeq`, `--timeout` = `25000` (validated `100..60000`), `--max` = `50` (`>= 1`).
  - Returns `{ seq, timedOut, events: Array<{ seq, event }> }` and exits `0` on both events and timeout.
  - After first event with `frame.seq > since`, clears timeout timer and coalesces rapid events for `50ms` (up to `--max`).
  - On `SIGINT`, aborts SSE stream and exits `130`.
- Related: [herdr dashboard live activity snapshot polling](../runners/20261228-112417-herdr-dashboard-live-activity.md) and [decision](../../decisions/20261228-163336-genba-add-snapshot-and-events-wait.md).
