---
scope: genba/cli
summary: Add genba snapshot and events wait commands with eventSeq cursor
why: Let remote clients fetch local Factory state in one call and long-poll SSE updates without spawning 5+ CLI processes
date: 2026-12-28
sources:
  - packages/contracts/src/factory.contract.ts
  - packages/factory/src/application/ports/store.port.ts
  - packages/cell/src/adapters/http/loopback-api.ts
  - apps/genba/src/cli/commands/snapshot.ts
  - apps/genba/src/cli/commands/events.ts
tags: [cli, factory, sse, snapshot]
---

- Added `latestEventSeq(): number` to `StorePort` and SQLite store adapter (returns `0` when empty).
- Added `eventSeq` to `healthContract` and `healthProcedure` for cheap outbox cursor reads.
- Added `eventStream(signal, options?)` returning `{ seq?, data }` with `?since=<n>` on `LoopbackApiPort`, keeping `events(signal)` unchanged.
- Added `genba snapshot` returning `version`, `seq`, `health`, `queue`, `inbox`, `incidents`, `stats`, and `activity` with zero forge calls.
  - Supports `--since-seq <n>` unchanged short-circuit, `--stats-since`, `--activity-limit`, and best-effort `inbox: null`.
- Added `genba events wait` long-polling `GET /events?since=<n>` with 50ms coalescing, `--timeout` (100..60000ms), `--max`, timeout exit 0, and clean SIGINT abort.
