---
title: factory loopback tunnel, SSE connect flush, and genba endpoint
summary: "localOnly allows any loopback port 1..65535, empty ?since= SSE replay flushes : connected immediately, and genba endpoint reports daemon URL/token without auto-start"
paths:
  - packages/factory/src/adapters/hono/middlewares.ts
  - packages/factory/src/adapters/hono/routes/events.route.ts
  - apps/genba-core/src/cli/commands/endpoint.ts
  - apps/genba-core/src/cli/commands-registry.ts
sources:
  - packages/factory/src/adapters/hono/middlewares.ts
  - packages/factory/src/adapters/hono/routes/events.route.ts
  - apps/genba-core/src/cli/commands/endpoint.ts
  - apps/genba-core/src/cli/commands-registry.ts
  - packages/factory/test/blackbox/server.test.ts
  - apps/genba-core/src/__tests__/endpoint.test.ts
  - .genba/memory/decisions/20261228-223806-genba-add-tunnel-endpoint-sse-flush.md
verifiedAt: cef5db8
---

# factory loopback tunnel, SSE connect flush, and genba endpoint

- `localOnly(_port)` accepts `Host` matching `127.0.0.1:<port>` or `localhost:<port>` for integer ports `1..65535` (no leading zeros, no missing port, no suffix spoofing), so SSH port-forwarded clients on arbitrary local ports are not rejected with `403`.
  - `_port` is unused in the check to keep the `createApp` signature stable.
  - Rejects any request with an `Origin` header (`403`) and relies on bearer auth on protected routes.
- `GET /api/v1/events` tracks `wroteEvent` during `cursor !== null` replay and buffer drain; when zero events are written, it writes `: connected\n\n` immediately before starting the `SSE_KEEPALIVE_MS` interval instead of waiting for the first `: beat\n\n`.
  - Preserves replay ordering, `Last-Event-ID` precedence, and `seq > lastSeq` deduplication.
- `genba endpoint [--json]` resolves `realpathSync(await repoRootOf(deps))` and probes via `findDaemon(deps)` with zero auto-start:
  - Running `--json` reads `CLI_TOKEN_FILE` from `stateDirOf(link.health.repoRoot)` (empty string if missing) and prints `{ state: "running", repoRoot, port, url, token, eventSeq }`.
  - Running plain text prints `running  <url>  port=<port>  seq=<eventSeq>` and omits `token`.
  - Stopped prints `{ state: "stopped", repoRoot }` (`--json`) or `stopped  <repoRoot>`, exit `0`.
- Related: [genba snapshot and events wait cursor contract](./20261228-164909-snapshot-and-events-wait.md) and [decision](../../decisions/20261228-223806-genba-add-tunnel-endpoint-sse-flush.md).
