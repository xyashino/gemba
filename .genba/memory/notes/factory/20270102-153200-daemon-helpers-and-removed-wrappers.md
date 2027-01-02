---
title: Shared CLI daemon helpers and removed legacy command wrappers
summary: daemon-helpers.ts centralizes STOP_TIMEOUT_MS, POLL_MS, MAX_CELLS, cell count parsing, and PID exit polling; runCell* and runProject* wrappers are removed
sources:
  - apps/gemba-core/src/cli/daemon-helpers.ts
  - apps/gemba-core/src/cli/commands/daemon.ts
  - apps/gemba-core/src/cli/commands/server.ts
  - apps/gemba-core/src/cli/commands/cells.ts
  - apps/gemba-core/src/cli/commands/projects.ts
  - apps/gemba-core/src/__tests__/host-commands.test.ts
paths:
  - apps/gemba-core/src/cli/daemon-helpers.ts
  - apps/gemba-core/src/cli/commands/daemon.ts
  - apps/gemba-core/src/cli/commands/server.ts
  - apps/gemba-core/src/cli/commands/cells.ts
  - apps/gemba-core/src/cli/commands/projects.ts
verifiedAt: 1167e56
---

# Shared CLI daemon helpers and removed legacy command wrappers

- `apps/gemba-core/src/cli/daemon-helpers.ts` owns `STOP_TIMEOUT_MS` (`10_000`), `POLL_MS` (`100`), `MAX_CELLS` (`32`), `cellCountSchema`, `parseCellCount`, and `waitForProcessExit(deps, pid, label = 'daemon')`.
- Callers keep distinct timeout error prefixes: `daemon.ts` uses default `'daemon'`; `server.ts` passes `'gc server'`.
- `runCellList`, `runCellScale`, `runProjectAdd`, `runProjectList`, `runProjectRm` and their `*Options` types are removed. Test migrated commands via `*.runRaw(deps, [...])` (updates [cli-command-wrapper-and-runraw](./20261231-173638-cli-command-wrapper-and-runraw.md)).
- Related: [ADR 20270102-152629-gemba-unify-daemon-and-labels](../../decisions/20270102-152629-gemba-unify-daemon-and-labels.md).
