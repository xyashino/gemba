---
title: Add on-demand plain SSH tunnel client and private endpoint cache
line: feature
type: feat
priority: high
depends_on: factory-tunnel-endpoint-and-sse
plan: ssh-tunnel-comms
---

## Objective

Add an on-demand Genba connection and plain-SSH tunnel manager on the local PC that discovers remote Factory endpoints, caches tunnel state privately, forwards live Factory HTTP/SSE traffic over loopback, recovers when a remote Factory restarts on a new port, and tears down SSH processes when closed or idle.

## Context

- `factory-tunnel-endpoint-and-sse` provides `genba endpoint --json`, loopback-port-tolerant `localOnly`, and immediate SSE `: connected\n\n` flush.
- Architectural decision: **Genba owns the SSH tunnel using plain `ssh`** (zero dependency on `herdr` or `hc`, which does not provide TCP port forwarding). This keeps the connection layer reusable across Herdr plugins, local CLI, and future Web UI.
- Cardinality & collision invariant: Genba runs `1 Factory : 1 repo` (`packages/factory/src/start.ts`), binding dynamic port `0` with a fresh random `cli-token` on every `genba start`. A user may run the **same repo** locally on their PC and on a remote VPS simultaneously, or multiple repos on the same VPS. Therefore the tunnel must always bind a free ephemeral local port on `127.0.0.1` instead of hardcoding a fixed port.
- Resource invariant: tunnels must be strictly **on-demand** — started only when a client connects to a target `(sshTarget, cwd)` and torn down immediately on `disconnect` or after an idle lease timeout (`60s` default) so idle VPS machines consume zero resources.
- Non-interactive SSH shells on remote VPS hosts often omit `$HOME/.local/bin` from `PATH`. Remote discovery must try `genba endpoint --json` and fall back to `"$HOME/.local/bin/genba" endpoint --json` (same pattern as `packages/herdr-genba-mod/src/modules/sheet-side-genba/core/genba-probe.ts`).
- `packages/os-kit/src/fs/private-dir.ts` provides `ensurePrivateDir` (`0700`) and `packages/line/src/state-dir.ts` computes XDG state directories.
- Repo constraints: `apps/genba/src/cli/` never imports `@repo/factory/**`; comments are banned by `repo/no-comments`; `as unknown as` is banned by `repo/no-double-cast`.

## Requirements

- **Private tunnel cache (`apps/genba/src/cli/services/tunnel-cache.ts`)**:
  - Deterministic key: `sha256` hex prefix of `JSON.stringify([sshTarget ?? null, cwd])`.
  - Store active tunnel records (`{ targetKey, sshTarget, cwd, remotePort, localPort, token, sshPid, lastEventSeq, updatedAt }`) in memory and mirror to `$XDG_STATE_HOME/genba/tunnels/<targetKey>.json` with `0600` permissions inside a `0700` directory (`ensurePrivateDir`).
  - Never write tokens or tunnel records into git repositories or world-readable paths.
- **1-shot endpoint discovery**:
  - Local target (`sshTarget` omitted/null): probe local daemon directly via `findDaemon` (no SSH process).
  - Remote target (`sshTarget`, `cwd`): run 1-shot `ssh <sshTarget>` executing `cd <shell-quoted cwd> && genba endpoint --json` (with `"$HOME/.local/bin/genba"` fallback on exit `127`).
  - If remote returns `{ state: "stopped" }`, return `{ state: "no_daemon", repoRoot }` immediately without spawning a tunnel.
- **On-demand plain-SSH tunnel lifecycle**:
  - Allocate a free local loopback port on `127.0.0.1`.
  - Spawn `ssh -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -L 127.0.0.1:<localPort>:127.0.0.1:<remotePort> <sshTarget>`.
  - Wait until `GET http://127.0.0.1:<localPort>/api/v1/health` with `Authorization: Bearer <token>` returns `200` (with bounded timeout; kill `sshPid` on failure).
  - Reuse an existing healthy cached tunnel for the same `(sshTarget, cwd)` if `sshPid` is alive and `/api/v1/health` returns `200`; clean up dead/orphan `sshPid` entries automatically.
- **Restart recovery**:
  - When a health check or request through a cached tunnel fails with `401` (rotated `cli-token`) or `ECONNREFUSED` (remote Factory restarted on a new port or `ssh` died), invalidate the cache entry, kill stale `sshPid`, re-run 1-shot discovery, re-open the tunnel, and return the fresh endpoint so callers can resume SSE from `lastEventSeq`.
- **Teardown & idle lease**:
  - `disconnect`: send `SIGTERM` (then `SIGKILL` fallback) to `sshPid` and remove the cache file.
  - Support an idle lease (`--idle-ms`, default `60000`) and heartbeat renewal so abandoned tunnels self-terminate.
- **CLI surface (`apps/genba/src/cli/commands/tunnel.ts` + `commands-registry.ts`)**:
  - `genba tunnel connect [--ssh <target>] [--cwd <path>] [--json]` -> prints `{ state: "connected", url, localPort, remotePort, token, eventSeq, sshPid? }` or `{ state: "no_daemon", repoRoot }` under `--json` (plain text omits `token`).
  - `genba tunnel status [--ssh <target>] [--cwd <path>] [--json]` -> reports active cached tunnel state without spawning SSH (plain text omits `token`).
  - `genba tunnel disconnect [--ssh <target>] [--cwd <path>] [--json]` -> tears down tunnel and removes cache entry.

## Implementation steps

1. **Create private tunnel cache**: add `apps/genba/src/cli/services/tunnel-cache.ts` for deterministic target hashing, `0700`/`0600` XDG file persistence under `$XDG_STATE_HOME/genba/tunnels/`, and orphan `sshPid` detection/cleanup.
2. **Create tunnel manager service**: add `apps/genba/src/cli/services/tunnel-manager.ts` with injected process/HTTP/clock ports implementing local discovery, 1-shot remote SSH discovery (with safe `cwd` quoting and `$HOME/.local/bin/genba` fallback), ephemeral local port allocation, `ssh -N -L` spawn + `/api/v1/health` readiness wait, `401`/`ECONNREFUSED` cache invalidation + re-discovery recovery, and `SIGTERM`/`SIGKILL` teardown.
3. **Wire CLI commands**: add `apps/genba/src/cli/commands/tunnel.ts` (`connect`, `status`, `disconnect`) and register `['tunnel', 'connect']`, `['tunnel', 'status']`, `['tunnel', 'disconnect']` plus `USAGE` in `apps/genba/src/cli/commands-registry.ts`.
4. **Add blackbox & recovery tests**: add `apps/genba/src/__tests__/tunnel.test.ts` with stubbed process/SSH/HTTP adapters (zero real network or SSH calls in CI) covering:
   - Local target connect (no SSH spawned).
   - Remote stopped (`no_daemon`, no tunnel spawned).
   - Remote connect, cache reuse, and token omission in plain-text output.
   - Recovery on `401` and `ECONNREFUSED` (cache invalidated, stale `sshPid` killed, new port + token discovered).
   - Disconnect teardown and stale orphan `sshPid` cleanup.
5. **Verify & log decision**: run `bun run ci:verify` and `bun run nitpick:check`, and add one ADR entry in `.genba/memory/decisions/`.

## Open decisions

- Idle lease default: `60s` without heartbeat before auto-teardown.
- Tunnel cache location: `$XDG_STATE_HOME/genba/tunnels/<sha256-prefix>.json` (`0600` in `0700` dir).

## Out of scope

- Herdr UI mods (`packages/herdr-genba-mod`, handled in `herdr-shared-machine-state-and-connection-fsm`).
- Hardcoding a fixed port in `.genba/config.json`.
- Building `apps/hub`.

## Done when

- [ ] Remote target discovery runs 1-shot `genba endpoint --json` over plain `ssh` (with `$HOME/.local/bin/genba` fallback) and returns `no_daemon` when stopped
- [ ] Tunnel binds a free local loopback port, caches state at `0600` under XDG state dir, reuses healthy tunnels, and kills `sshPid` on disconnect or idle lease expiry
- [ ] `401` and `ECONNREFUSED` trigger automatic cache invalidation, stale PID cleanup, re-discovery, and re-tunneling
- [ ] Tests cover local, remote, recovery, and teardown without real SSH calls
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
