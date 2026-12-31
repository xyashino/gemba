---
scope: genba
summary: Fall back to daemon.pid in gc stop on token mismatch
why: Avoid misleading port conflict errors when cli-token is stale and let gc stop terminate live daemons cleanly
date: 2026-12-31
---

- Add `DaemonAuthError` and `liveDaemonPidOf` in `apps/genba-core/src/cli/daemon-link.ts` to verify live `gc __daemon` PID from `daemon.pid`
- Map HTTP 401 from live host daemon to `DaemonAuthError` instead of `PortConflictError`
- Update `runStop` in `apps/genba-core/src/cli/commands/daemon.ts` to fall back to `SIGTERM` on verified `daemon.pid` when auth fails or `addr` is unreachable
- Add unit tests in `apps/genba-core/src/__tests__/daemon-link.test.ts` covering token mismatch, port conflict, and PID fallback stop
