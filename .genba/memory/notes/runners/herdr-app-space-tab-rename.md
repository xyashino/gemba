---
title: herdr-app unnamed auto-adopted spaces and tabs
summary: Auto-adopted hc spaces and tabs need best-effort herdr-app rename calls to show real names
paths:
  - packages/runners/src/herdr-core.ts
  - packages/runners/src/__tests__/herdr-core-runner.test.ts
sources:
  - packages/runners/src/herdr-core.ts
  - packages/runners/src/__tests__/herdr-core-runner.test.ts
  - .genba/memory/decisions/20261221-191600-runners-rename-herdr-app-spaces.md
  - .genba/memory/decisions/20261227-160300-runners-use-herdr-core-rpc.md
  - .genba/memory/decisions/20261227-160500-runners-fix-herdr-app-rename-race.md
verifiedAt: c9861bc
---

# herdr-app unnamed auto-adopted spaces and tabs

`herdr-app` auto-adopts `hc` terminals carrying `herdr.space=<workspace>` and `herdr.tab=<tab>` labels asynchronously, creating unknown spaces unnamed (folder basename) and unknown tabs unnamed (numeric index `1`, `2`, ...).

In `createHerdrCoreRunner` (`packages/runners/src/herdr-core.ts`):

- `renameEntity(args)` runs `herdr-app` rename commands and retries with bounded backoff `[100, 200, 400, 800]` ms (5 attempts max) when `exitCode !== 0` and `stdout`/`stderr` matches `/no (?:space|tab)\b/i`.
- Retries stop immediately on thrown errors (e.g. `ENOENT`), non-adoption failures, or `deps.signal?.aborted` (sleep is abort-aware), keeping headless runs without `herdr-app` unaffected and `hc` as sole execution runtime.
- `renameSpace(workspace)` calls `herdr-app do space.rename --id <workspace> --name <workspace>` and adds `workspace` to `renamedSpaces` only after exit code `0`, so failed renames retry on subsequent starts.
- `renameTab(tab)` calls `herdr-app do tab.rename --id <tab> --name <tab>` via `renameEntity`.
- Both run after ensuring/spawning the `logs` terminal (`LOGS_TAB = 'logs'`) and after each station `terminal.run` RPC call.
