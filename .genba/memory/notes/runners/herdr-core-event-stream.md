---
title: herdr-core JSON-RPC event stream recovery and backoff
summary: Pitfalls for hc connect dual connections, spawn errors, reconnect backoff reset, missed snapshots, and safe fact payloads
paths:
  - packages/runners/src/herdr-core-rpc.ts
  - packages/runners/src/herdr-core.ts
  - packages/runners/src/__tests__/herdr-core-rpc.test.ts
  - packages/runners/src/__tests__/herdr-core-runner.test.ts
  - packages/cell/src/runtime/deps.ts
  - packages/cell/src/runtime/loop.ts
  - packages/cell/src/__tests__/cell-events-bridge.test.ts
sources:
  - packages/runners/src/herdr-core-rpc.ts
  - packages/runners/src/herdr-core.ts
  - packages/runners/src/runner.port.ts
  - packages/runners/src/__tests__/herdr-core-rpc.test.ts
  - packages/runners/src/__tests__/herdr-core-runner.test.ts
  - packages/cell/src/runtime/deps.ts
  - packages/cell/src/runtime/loop.ts
  - packages/cell/src/__tests__/cell-events-bridge.test.ts
  - .genba/memory/decisions/20261221-170547-runners-add-herdr-core-event-bridge.md
  - .genba/memory/decisions/20261221-213702-runners-add-blocked-agent-detection.md
  - .genba/memory/decisions/20261221-215008-genba-add-herdr-events-bridge.md
  - .genba/memory/decisions/20261227-160300-runners-use-herdr-core-rpc.md
  - .genba/memory/decisions/20261227-162442-runners-add-herdr-keep-recovery.md
verifiedAt: 9081924
---

# herdr-core JSON-RPC event stream recovery and backoff

In `createHerdrCoreRpcClient` (`packages/runners/src/herdr-core-rpc.ts`) and `createHerdrCoreRunner` (`packages/runners/src/herdr-core.ts`):

- Plain `hc connect` switches a subscribed connection to notifications-only, so the RPC client keeps separate connections for `call()` requests and `events.subscribe`.
- Attach `child.once('error', notifyClose)` and `child.stdin?.on('error', notifyClose)` in `defaultHcTransport()` (and swap to no-op `'error'` handlers before `stdin.end()`/`kill()` on `close()`). Without it, async `spawn()` or pipe errors (`ENOENT`, `EACCES`, `EPIPE`) crash the Cell instead of triggering fallback + reconnect.
- Reset `reconnectAttempts = 0` only after parsing a valid JSON-RPC snapshot (`id: 1` result or inline `{ seq, terminals }`) or notification (string `method`). Resetting on open or arbitrary JSON causes immediate disconnects to loop at `RECONNECT_BASE_MS` (`100ms`) instead of backing off to `RECONNECT_MAX_MS` (`2_000ms`).
- Snapshot lines (`{ seq, terminals }`) overwrite `lastSeq = seq` (not `Math.max`) so a restarted `hc` server emitting lower sequence numbers does not drop new events.
- Agent station terminals launch with `keep: true` (`logs` tab stays unkept). `lost` is not in `TERMINAL_END_KINDS`: on `lost` or when a `missed` snapshot omits an active run, the runner enters `recovering`, emits `[FACT]_HERDR_LOST`, and starts a bounded grace timer (`DEFAULT_RECOVERY_GRACE_MS = 30_000`, override via `HerdrCoreDeps.recoveryGraceMs`).
- On `restarted`, or when a snapshot/`terminal.get` reports `state: 'live'` while `recovering`, the runner clears the timer, exits `recovering`, emits `[FACT]_HERDR_RESTARTED` (for snapshot/`terminal.get` recovery), and keeps `wait()` pending. If the grace timer expires, `wait()` resolves with `LOST_EXIT` (`-1`).
- While `recovering`, `send()` and `interrupt()` return `false` without RPC calls. On `abort()`, the runner clears the recovery timer, calls best-effort `terminal.keep` with `keep: false`, and kills the terminal so explicit kills stay final.
- `missed` without inline `terminals` calls `terminal.list` (`{ all: true, labels: { genba: 'true' } }`).
- `factPayloadOf()` whitelists `kind`, `address`, `seq`, `state`, `exitCode`, `signal`, `reason`, `status`, `turn`, and `foreground` (`conciseForegroundOf()` strips arguments and keeps basename truncated to `64` chars); never forward `argv`, env vars, secrets, or prompts.
- Per-run `turn` (default `0`) and deduplicated `(status, turn, msg)` updates from `events.subscribe` (`status`/`turn`), snapshot reconciliation, and `terminal.get` fallback feed `RunSpec.onStatus` (passed through by `routing.ts`, ignored by headless runs). `agentStatusOf()` accepts both object (`{ state | status, msg? }`) and flat-string `AgentStatus` (`working`, `idle`, `done`, `blocked`, `error`) payloads, ignoring unknown statuses and events after `aborted` or `ended`.
- `cellDepsOf()` (`packages/cell/src/runtime/deps.ts`) wires `onEvent` via `createCellEventForwarder` to `POST /cells/events` ([Order Lifecycle and Factory](../../knowledge/order-lifecycle.md)): ignores non-contract kinds (`created`, `removed`), redacts secrets with `redactSecrets`, deduplicates consecutive `(kind, state, turn, detail)` per terminal address (clearing on `finished` only, not `lost`, so `lost` -> `restarted` preserves tracking), attaches active `{ orderId, stationId }` tracked in `loop.ts`, and swallows sync/async transport errors so telemetry never fails a station.
- Tests inject fake `rpc` or `transport` factories so no real `hc` process spawns in CI ([CI has no runner CLIs](../testing/no-runner-clis-in-ci.md)); `packages/cell/src/__tests__/support/fake-hc.ts` implements `hc connect` (including `keep` on `terminal.run` and `terminal.keep`) for end-to-end tests.
