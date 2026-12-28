---
title: Add factory loopback tunnel support, SSE connect flush, and genba endpoint command
line: standard
type: feat
priority: high
plan: ssh-tunnel-comms
---

## Objective

Enable plain SSH port forwarding to a local Genba Factory daemon without `Host` header rejection, flush SSE streams immediately when resuming with `?since=`, and add a 1-shot `genba endpoint --json` CLI command for remote port and token discovery.

## Context

- Genba runs `1 Factory : 1 repo` (`packages/factory/src/start.ts`), binding dynamic port `0` on `127.0.0.1` and generating a fresh random `cli-token` on every `genba start`. Both `addr` and `cli-token` are stored at `0600` in `$XDG_STATE_HOME/genba/<repo-hash>/`.
- To connect a local PC to a remote VPS Factory over plain SSH (`ssh -N -L 127.0.0.1:<localPort>:127.0.0.1:<remotePort> <vps>`), the PC allocates a free `<localPort>` (avoiding collisions when the same repo also runs locally on the PC).
- `packages/factory/src/adapters/hono/middlewares.ts` currently defines `localOnly(port)` allowing only exact `127.0.0.1:${port}` and `localhost:${port}` `Host` headers. A tunneled request arrives with `Host: 127.0.0.1:<localPort>` and currently gets `403 Forbidden`.
  - Allowing any valid loopback port (`127.0.0.1:<1..65535>` or `localhost:<1..65535>`) preserves DNS-rebinding and browser protection because any `Origin` header is still rejected (`403`) and `requireToken` enforces bearer auth on every route.
- `packages/factory/src/adapters/hono/routes/events.route.ts` currently writes `: connected\n\n` only when `cursor === null`. When `?since=<seq>` has zero events to replay (e.g. `?since=0` on an empty outbox or `?since=<latest>`), nothing is written until the first `SSE_KEEPALIVE_MS` (5000ms) `: beat\n\n`, delaying client stream readiness by 5 seconds.
- `apps/genba/src/cli/daemon-link.ts` provides `findDaemon(deps)` (returning `{ api, health, url } | null`, never auto-starting) and reads `CLI_TOKEN_FILE` from `stateDirOf(root)`.
- `apps/genba/src/cli/commands-registry.ts` registers CLI commands and `USAGE`.
- Repo constraints: `apps/genba/src/cli/` never imports `@repo/factory/**`; comments are banned by `repo/no-comments`; `as unknown as` is banned by `repo/no-double-cast`.

## Requirements

- **Loopback `Host` check (`packages/factory/src/adapters/hono/middlewares.ts`)**:
  - Update `localOnly` to accept `127.0.0.1:<port>` and `localhost:<port>` for any integer port `1..65535`.
  - Keep rejecting any request with an `Origin` header (`403 Forbidden`) or any non-loopback / malformed `Host` header (`403 Forbidden`).
- **Immediate SSE flush (`packages/factory/src/adapters/hono/routes/events.route.ts`)**:
  - When `cursor !== null` and zero events are written during replay and buffer drain, immediately write `: connected\n\n` before starting the `SSE_KEEPALIVE_MS` interval.
  - Preserve existing replay ordering, `Last-Event-ID` precedence, and `seq > lastSeq` deduplication.
- **Discovery command (`apps/genba/src/cli/commands/endpoint.ts` + `commands-registry.ts`)**:
  - Add `genba endpoint [--json]`.
  - Resolve repo root via `repoRootOf(deps)` and probe via `findDaemon(deps)` (never auto-start a daemon).
  - Running daemon:
    - `--json`: output `{ state: "running", repoRoot, port, url, token, eventSeq }` to stdout, exit `0`.
    - Plain text: output a concise status line with `url`, `port`, and `eventSeq`, **omitting `token`**.
  - Stopped daemon:
    - `--json`: output `{ state: "stopped", repoRoot }` to stdout, exit `0`.
    - Plain text: output `stopped` status line, exit `0`.
  - Never print `token` to stderr or write it to new files.

## Implementation steps

1. **Relax loopback port check**: in `packages/factory/src/adapters/hono/middlewares.ts`, replace the exact-port `hosts` list in `localOnly` with a validated loopback-host matcher (`127.0.0.1:<1..65535>` and `localhost:<1..65535>`) while preserving `Origin` rejection.
2. **Flush SSE on empty replay**: in `packages/factory/src/adapters/hono/routes/events.route.ts`, track whether any event was written during `cursor !== null` replay/buffer drain; if zero events were written, call `enqueue(() => stream.write(': connected\n\n'))` before starting `keepalive`.
3. **Add `genba endpoint` command**:
   - Create `apps/genba/src/cli/commands/endpoint.ts` using `findDaemon(deps)` and reading `CLI_TOKEN_FILE` from `stateDirOf(root)` when running.
   - Register `['endpoint']` with `--json` and update `USAGE` in `apps/genba/src/cli/commands-registry.ts`.
4. **Add tests**:
   - In `packages/factory/test/blackbox/`, verify `localOnly` accepts `127.0.0.1:<otherPort>` and `localhost:<otherPort>`, rejects `Origin` and foreign/malformed `Host`, and `GET /api/v1/events?since=<latest>` flushes `: connected\n\n` immediately (well under `SSE_KEEPALIVE_MS`).
   - Add `apps/genba/src/__tests__/endpoint.test.ts` covering running (`--json` includes token, plain text omits token) and stopped states.
5. **Verify & log decision**: run `bun run ci:verify` and `bun run nitpick:check`, and add one ADR entry in `.genba/memory/decisions/`.

## Out of scope

- Spawning or managing SSH tunnels (handled in `cli-ssh-tunnel-client`).
- Changes to `packages/herdr-genba-mod`.
- Adding a fixed port to `.genba/config.json`.

## Done when

- [ ] `localOnly` allows any valid loopback port `1..65535` while still rejecting `Origin` and foreign/malformed `Host`
- [ ] `GET /api/v1/events?since=<latest>` flushes `: connected\n\n` immediately on connect
- [ ] `genba endpoint --json` returns running `{ state, repoRoot, port, url, token, eventSeq }` or `{ state: "stopped", repoRoot }` with zero auto-start, and non-JSON omits `token`
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
