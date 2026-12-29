---
scope: genba/factory
summary: Allow loopback tunnel ports, flush empty SSE replay, add endpoint cmd
why: Enable plain SSH port-forwarded remote CLI access without 403 or 5s SSE delay
date: 2026-12-28
sources:
  - packages/factory/src/adapters/hono/middlewares.ts
  - packages/factory/src/adapters/hono/routes/events.route.ts
  - apps/genba/src/cli/commands/endpoint.ts
  - apps/genba/src/cli/commands-registry.ts
tags: [factory, sse, cli, tunnel]
---

- Relax `localOnly` to allow `127.0.0.1:<1..65535>` and `localhost:<1..65535>`
  - Keep rejecting any `Origin` header and non-loopback or malformed `Host` headers
  - Keep `localOnly(_port: number)` signature so `createApp` stays unchanged
- Flush `: connected\n\n` immediately on `GET /api/v1/events` when `?since=` replay and buffer drain write zero events
  - Preserve replay ordering, `Last-Event-ID` precedence, and `seq > lastSeq` deduplication
- Add `genba endpoint [--json]` probing via `findDaemon(deps)` with zero auto-start
  - Running `--json` prints `{ state: "running", repoRoot, port, url, token, eventSeq }` to stdout
  - Running plain text prints status line with `url`, `port`, and `seq` while omitting `token`
  - Stopped prints `{ state: "stopped", repoRoot }` or `stopped  <repoRoot>`, exit `0`
