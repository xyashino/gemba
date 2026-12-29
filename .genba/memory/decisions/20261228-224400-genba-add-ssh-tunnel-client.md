---
scope: genba/cli
summary: Add on-demand plain SSH tunnel client and private endpoint cache
why: Remote VPS Factories bind dynamic loopback ports with rotated tokens; plain SSH tunnels avoid hc coupling and isolate per-repo endpoints safely
date: 2026-12-28
sources:
  - apps/genba/src/cli/services/tunnel-cache.ts
  - apps/genba/src/cli/services/tunnel-manager.ts
  - apps/genba/src/cli/commands/tunnel.ts
  - apps/genba/src/cli/commands-registry.ts
tags: [ssh, tunnel, cli, security]
---

- Added private tunnel cache in `apps/genba/src/cli/services/tunnel-cache.ts` keyed by 16-char sha256 hex of `JSON.stringify([sshTarget ?? null, cwd])`.
  - Mirrors records in memory and under `$XDG_STATE_HOME/genba/tunnels/<key>.json` with `0700` dir (`ensurePrivateDir`) and `0600` file mode.
- Added on-demand plain-SSH tunnel manager in `apps/genba/src/cli/services/tunnel-manager.ts` with injected process, fetch, port allocation, and clock ports.
  - Local targets (`sshTarget == null`) probe via local daemon lookup with zero SSH calls.
  - Remote discovery runs 1-shot `ssh <target> cd '<quoted>' && genba endpoint --json`, falling back to `"$HOME/.local/bin/genba"` on exit `127`, returning `no_daemon` when stopped.
  - Allocates an ephemeral `127.0.0.1` port, spawns `ssh -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -L 127.0.0.1:<local>:127.0.0.1:<remote> <target>`, and waits for `200` on `/api/v1/health`.
  - Reuses healthy cached tunnels and refreshes `updatedAt`/`lastEventSeq`; invalidates cache, kills stale `sshPid`, and rediscovers on `401`, unreachable/`ECONNREFUSED`, dead PID, or expired idle lease (default `60s`).
  - `disconnect` and `sweepIdle` send `SIGTERM` with `SIGKILL` fallback after grace timeout and remove cache files.
- Registered `genba tunnel connect|status|disconnect` in `apps/genba/src/cli/commands/tunnel.ts` and `apps/genba/src/cli/commands-registry.ts`.
  - Plain-text output omits `token`; `--json` returns structured state payloads including `token` when connected.
- Added black-box stubbed tests in `apps/genba/src/__tests__/tunnel.test.ts` with zero real SSH or network calls.
