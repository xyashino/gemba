---
title: herdr-core conditional send (--if) status matching
summary: hc send --json --if idle exits 0 only on idle and exits 10 (status_mismatch) on working, done, and unreported status
paths:
  - packages/runners/src/herdr-core.ts
  - packages/runners/src/runner.port.ts
  - packages/runners/src/routing.ts
  - packages/cell/src/runtime/station-operator.ts
sources:
  - packages/runners/src/herdr-core.ts
  - packages/runners/src/runner.port.ts
  - packages/runners/src/routing.ts
  - packages/runners/src/__tests__/herdr-core-runner.test.ts
  - packages/cell/src/runtime/station-operator.ts
  - .genba/memory/decisions/20261221-214205-runners-add-idle-nudge-and-warm-send.md
  - .genba/memory/decisions/20261227-160300-runners-use-herdr-core-rpc.md
verifiedAt: 8aeb434
---

# herdr-core conditional send (`--if`) status matching

`RunnerPort.send(handle, text, options?: SendOptions)` accepts optional `{ ifStatus?: 'idle' | 'working' }`. `createHerdrCoreRunner` calls `terminal.send` over `hc connect` JSON-RPC with `{ terminal, text, if: options.ifStatus }` (no `force`); `createRoutingRunner` forwards `options` to the owning runner.

- `terminal.send` with `if: 'idle'` (CLI `hc send --json --if idle`) succeeds when terminal status is `idle`.
- It rejects with `status_mismatch` (CLI exit `10`, nothing typed) when terminal status is `working`, `done`, or unreported. `herdr-core.ts` returns `false` on any error or rejected status payload (`isSendAccepted`).
- Do **not** pass `{ ifStatus: 'idle' }` when nudging a terminal whose status is `done`; use plain `send` so the nudge is actually delivered.
- For warm retries, prefer `{ ifStatus: 'idle' }` when `WarmSession.lastStatus === 'idle'` to skip `interrupt`; if rejected (`false`) or status is not `idle`, fall back to `interrupt` + plain `send`.
