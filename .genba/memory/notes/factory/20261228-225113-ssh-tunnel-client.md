---
title: on-demand plain-SSH tunnel client and private endpoint cache
summary: "genba tunnel caches 0600 records under XDG state dir, discovers via 1-shot ssh with local homedir cwd and ~/.local/bin fallback, and recovers on 401/unreachable/idle expiry"
paths:
  - apps/gemba-core/src/cli/services/tunnel-cache.ts
  - apps/gemba-core/src/cli/services/tunnel-manager.ts
  - apps/gemba-core/src/cli/commands/tunnel.ts
  - apps/gemba-core/src/cli/commands-registry.ts
sources:
  - apps/gemba-core/src/cli/services/tunnel-cache.ts
  - apps/gemba-core/src/cli/services/tunnel-manager.ts
  - apps/gemba-core/src/cli/commands/tunnel.ts
  - apps/gemba-core/src/cli/commands-registry.ts
  - apps/gemba-core/src/__tests__/tunnel.test.ts
  - .genba/memory/decisions/20261228-224400-genba-add-ssh-tunnel-client.md
verifiedAt: 4d28271
---

# on-demand plain-SSH tunnel client and private endpoint cache

- `tunnel-cache.ts` keys entries by 16-char `sha256` hex prefix of `JSON.stringify([sshTarget ?? null, cwd])`.
  - Mirrors records in memory and `$XDG_STATE_HOME/genba/tunnels/<key>.json` (fallback `~/.local/state/genba/tunnels`), `0700` dir (`ensurePrivateDir`), `0600` file mode.
  - `pruneDead(isAlive)` drops entries with dead `sshPid` from memory and disk.
- `tunnel-manager.ts` owns plain-`ssh` tunnels with injected process, fetch, port allocation, and clock ports.
  - Local targets (`sshTarget == null`) probe via `findLocalDaemon` with zero SSH spawns.
  - Remote discovery spawns `ssh` with local `homedir()` as `cwd` (never the remote target path, which may not exist locally), single-quote escapes remote `cwd`, runs `cd '<quoted>' && genba endpoint --json`, and falls back to `"$HOME/.local/bin/genba" endpoint --json` on exit `127`.
  - Remote `stopped` returns `{ state: "no_daemon", repoRoot }` without spawning a tunnel.
  - Opens ephemeral `127.0.0.1` port, creates `<key>.ssh.log` with `0600` mode, spawns `ssh -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -L 127.0.0.1:<local>:127.0.0.1:<remote> <target>`, and polls `GET /api/v1/health` with `Authorization: Bearer <token>`.
  - Reuses healthy cached tunnels and refreshes `updatedAt`/`lastEventSeq`.
  - Kills `sshPid` (`SIGTERM`, `SIGKILL` fallback after grace timeout), deletes cache entry, and rediscovers on `401`, unreachable/`ECONNREFUSED`, dead PID, expired idle lease (default `60_000ms`), or `recover()`.
  - Health failure during initial tunnel open also kills the newly spawned `sshPid` before throwing.
- `genba tunnel connect|status|disconnect [--ssh <target>] [--cwd <path>] [--idle-ms <ms>] [--json]`:
  - Plain text omits `token`; `--json` includes `token` when `state: "connected"`.
  - `status` never spawns SSH; prunes dead/expired entries as `disconnected` or reports `stale` (`reason: unauthorized | unreachable | error`).
- Related: [factory loopback tunnel, SSE connect flush, and genba endpoint](./20261228-224105-tunnel-endpoint-and-sse-flush.md) and [decision](../../decisions/20261228-224400-genba-add-ssh-tunnel-client.md).
