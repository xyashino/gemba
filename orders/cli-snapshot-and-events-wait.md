---
title: Add genba snapshot and genba events wait CLI commands
line: standard
type: feat
priority: medium
plan: herdr-live-tunnel
---

## Objective

Add `genba snapshot --json` and `genba events wait --json` so external clients (such as `herdr-genba-mod`) can fetch all local Factory dashboard state in one CLI invocation and receive near-instant event updates via long-polling over `herdr.exec`.

## Context

- `packages/factory/src/adapters/hono/routes/events.route.ts` already implements `GET /events` SSE streaming with `id: <seq>` frames and `?since=<seq>` / `Last-Event-ID` replay backed by `store.eventsSince(sinceSeq, limit)`.
- `packages/factory/src/application/ports/store.port.ts` exposes `eventsSince(sinceSeq, limit?)` but has no lightweight cursor/latest-sequence lookup, and `healthContract` in `packages/contracts/src/factory.contract.ts` does not return `eventSeq`.
- `packages/cell/src/ports/loopback-api.port.ts` and `packages/cell/src/adapters/http/loopback-api.ts` expose `events(signal)` yielding only parsed `data` lines without passing `?since=<seq>` or returning the SSE frame `id` (`seq`).
- `apps/genba/src/cli/commands-registry.ts` registers all CLI commands and `USAGE` text.
- Today, `packages/herdr-genba-mod/src/modules/genba-dashboard/integration/repository.ts` spawns 5+ separate `genba` processes per refresh (`--version`, `queue --all --json`, `orders inbox --json`, `incident --json`, `stats --json`, `watch --once --json`), which adds noticeable latency over remote `herdr.exec` on a VPS.

## Requirements

### 1. Factory cursor & SSE client support

- Expose the latest persisted outbox sequence (`latestEventSeq(): number`, returning `0` when the `events` table is empty) on `StorePort` (`packages/factory/src/application/ports/store.port.ts`) and its SQLite adapter (`packages/factory/src/adapters/sqlite/store.ts`).
- Include `eventSeq: z.number().int().min(0)` in `healthContract` (`packages/contracts/src/factory.contract.ts`) and the health procedure response so callers can read the current outbox head cheaply.
- Extend `LoopbackApiPort` (`packages/cell/src/ports/loopback-api.port.ts`) and `createLoopbackApi` (`packages/cell/src/adapters/http/loopback-api.ts`) so callers can stream SSE frames with `{ seq?: number; data: unknown }` and an optional `since?: number` cursor (passing `?since=<n>` to `GET /events`). Keep existing `events(signal)` callers (`runWatch`) working without regression.

### 2. `genba snapshot` command

- Register `snapshot [--since-seq <n>] [--stats-since <iso|duration>] [--activity-limit <n>] [--json]` in `apps/genba/src/cli/commands-registry.ts` and update `USAGE`.
- Requires a running daemon via `requireDaemon(deps)` (does not auto-start a daemon); makes zero forge (`gh`/`glab`) calls.
- When `--since-seq <n>` is provided and equals `health.eventSeq` (and `--since-seq` is a valid non-negative integer):
  - Print `{ "unchanged": true, "seq": <n> }` under `--json` and exit `0` without querying orders, incidents, stats, or inbox.
- Otherwise, collect in one command:
  - `version`: CLI version string (same source as `genba --version`)
  - `seq`: `health.eventSeq`
  - `health`: daemon health (`repoRoot`, `pid`, `desired`, `crashLoop`, `cells`)
  - `queue`: same JSON shape as `genba queue --all --json`
  - `inbox`: same JSON shape as `genba orders inbox --json` (best-effort; `null` if inbox cannot be read)
  - `incidents`: same JSON shape as `genba incident --json`
  - `stats`: same JSON shape as `genba stats --json` (respecting `--stats-since` when set)
  - `activity`: same JSON shape as `genba watch --once --limit <n> --json` (default `50`)
- Validate `--since-seq` and `--activity-limit` as non-negative / positive integers; invalid values exit non-zero with a clear `CliError`.

### 3. `genba events wait` command

- Register `events wait [--since <n>] [--timeout <ms>] [--max <n>] [--json]` in `apps/genba/src/cli/commands-registry.ts` and update `USAGE`.
- Requires a running daemon via `requireDaemon(deps)`.
- Defaults: `--since` defaults to current `health.eventSeq`, `--timeout` defaults to `25000` (clamped or validated to `100..60000`), `--max` defaults to `50`.
- Connects to `GET /events?since=<since>`:
  - If replayed events already exist (`seq > since`), collects up to `--max` immediately available events and exits `0`.
  - Otherwise waits up to `--timeout` ms; as soon as the first live event arrives (optionally coalescing events arriving within a short 50ms window up to `--max`), closes the stream and exits `0`.
  - On timeout with no new events, exits `0` with `{ "seq": <since>, "timedOut": true, "events": [] }`.
- JSON output shape: `{ "seq": <lastSeq>, "timedOut": <boolean>, "events": Array<{ "seq": number, "event": FactoryEvent }> }`.
- Handles `SIGINT` cleanly by aborting the SSE request and exiting.

## Open decisions

- Coalescing window in `genba events wait` after first live event | default: `50ms` (batches rapid back-to-back events into one response while staying near-instant).
- Whether `genba snapshot` includes CI `checks` | default: excluded, because `genba checks` calls GitHub/GitLab APIs and must not slow down local snapshots or violate zero-forge guarantees.

## Out of scope

- Modifying `packages/herdr-genba-mod` (handled in follow-up order `dashboard-snapshot-and-live-events`).
- Adding `apps/hub` or `genba hub` commands.
- Adding new Factory HTTP endpoints beyond `eventSeq` on `/health`.

## Done when

- [ ] `GET /api/v1/health` returns `eventSeq` reflecting the latest persisted event `seq` (or `0` when empty)
- [ ] `genba snapshot --json` returns `version`, `seq`, `health`, `queue`, `inbox`, `incidents`, `stats`, and `activity` in one command with zero forge calls
- [ ] `genba snapshot --since-seq <current> --json` returns `{ "unchanged": true, "seq": <current> }`
- [ ] `genba events wait --since <n> --timeout <ms> --json` returns immediately on new or replayed events with updated `seq`, and exits `0` with `timedOut: true` and `events: []` on timeout
- [ ] Tests cover `latestEventSeq`, `health.eventSeq`, SSE cursor parsing, `genba snapshot` (full + unchanged + invalid args), and `genba events wait` (replay, live event, timeout)
- [ ] One ADR entry added in `.genba/memory/decisions/`
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
