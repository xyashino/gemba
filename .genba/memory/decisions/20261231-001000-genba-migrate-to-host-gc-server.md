---
scope: genba/cli
summary: Switch gc daemon and CLI to 1-per-host gc server and single-VPS tunnel
why: Eliminate per-repo daemon processes, dynamic ports, and duplicate SSH tunnels on multi-repo hosts
date: 2026-12-31
sources:
  - packages/line/src/runtime-paths.ts
  - packages/line/src/state-dir.ts
  - packages/contracts/src/factory.contract.ts
  - packages/factory/src/start.ts
  - apps/genba-core/src/cli/daemon-link.ts
  - apps/genba-core/src/cli/commands-registry.ts
  - apps/genba-core/src/cli/services/tunnel-cache.ts
  - apps/genba-core/src/cli/services/tunnel-manager.ts
  - apps/genba-core/src/cli/services/issue-poller.ts
tags: [cli, factory, host-server, tunnel, multi-project]
---

- Replaced per-repo `stateDirOf(repoRoot)` with `hostDataDirOf` (`$XDG_DATA_HOME/gc`) and `hostStateDirOf` (`$XDG_STATE_HOME/gc`, `0700`/`0600`)
- Changed `DB_FILE` to `factory.db` and `PORT_ENV` to `GC_PORT`, reserving `GC_` in manifest env allowlist
- Switched factory startup to `startHostFactory` enforcing single host instance via `daemon.pid` in `hostDataDirOf`
- Replaced `repoRoot` in `/api/v1/health` and `/api/v1/snapshot` health payloads with `{ host, projectsCount }`
- Added `gc server start|stop|status`, `gc project add|ls|rm`, `gc cell ls|scale`, `order ls`, `incident ls`, and `-p/--project <id>` flags
- Added `resolveProjectOf(deps, api, projectFlag)` to resolve `-p/--project` or auto-register `realpath(cwd)` as `git-forge`
- Keyed SSH tunnels by `sshTarget` only under `$XDG_STATE_HOME/gc/tunnels/` and discovered via `gc __endpoint --json` without `cd <cwd>`
- Polled forge issues across all registered `git-forge` projects with per-project interval tracking and error isolation
- Kept `gc order run --once` embedded over `:memory:` SQLite; stateless cross-project Cells remain deferred to Order 5
