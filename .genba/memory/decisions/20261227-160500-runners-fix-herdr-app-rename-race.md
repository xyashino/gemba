---
scope: runners
summary: Retry herdr-app space and tab rename on adoption race
why: herdr-app adopts hc terminals asynchronously; premature rename exited with no space/tab and renamedSpaces memoized failures
tags: [runners, herdr-core, herdr-app, retry]
---

- Retry `herdr-app do space.rename` and `tab.rename` with bounded backoff `[100, 200, 400, 800]` ms when exit code is non-zero and `stdout`/`stderr` matches `no space` or `no tab`
- Stop retrying immediately on `ENOENT`, thrown errors, non-adoption failures, or `deps.signal?.aborted` (including abortable sleep)
- Add workspace to `renamedSpaces` only after `space.rename` exits `0`
- Add regression tests in `packages/runners/src/__tests__/herdr-core-runner.test.ts`
