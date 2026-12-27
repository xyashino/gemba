---
scope: runners
summary: Use persistent hc connect JSON-RPC 2.0 transport in herdr-core runner
why: Replace per-call hc CLI spawns and PaneSpec wrapper files with direct terminal.run API params and event streaming
date: 2026-12-27
sources:
  - packages/runners/src/herdr-core-rpc.ts
  - packages/runners/src/herdr-core.ts
  - packages/cell/src/runtime/deps.ts
  - packages/cell/src/__tests__/support/fake-hc.ts
tags: [runners, herdr-core, json-rpc]
---

- Add `packages/runners/src/herdr-core-rpc.ts` implementing multiplexed NDJSON JSON-RPC 2.0 over `hc connect`
  - Uses dedicated RPC and `events.subscribe` connections because plain `hc connect` switches a subscribed connection to notifications-only
  - Reconnects event stream with exponential backoff (100ms base, 2000ms cap), reset only on valid JSON-RPC messages
  - Rejects in-flight requests cleanly on disconnect, timeout, or close; ignores malformed lines
- Update `createHerdrCoreRunner` to route all `hc` operations and lifecycle events through the RPC client
  - Calls `terminal.run` directly with `argv`, `cwd`, `env` from `childEnvOf`, `labels`, `no_parent`, `no_notify`, and `size: { cols: 200, rows: 120 }`
  - Stops creating `PaneSpec`, `.pid`, and `.exit` files; removes `execCommand` from `HerdrCoreDeps` and `packages/cell/src/runtime/deps.ts`
  - Populates `RunHandle.pid` only when `terminal.run` returns a numeric pid; resolves `wait()` from events with bounded `terminal.get` fallback
  - Keeps `terminal.kill`, `terminal.read` (500 lines), staged `terminal.rm`, `send` with `if` (no `force`), `interrupt`, `logs` tab, `[FACT]_HERDR_*`, and `herdr-app` renames
- Add `connect` subcommand to `packages/cell/src/__tests__/support/fake-hc.ts` for end-to-end tests
- Add `packages/runners/src/__tests__/herdr-core-rpc.test.ts` and migrate `packages/runners/src/__tests__/herdr-core-runner.test.ts` to injectable RPC client fakes
