---
scope: gemba
summary: Fix Herdr local repo cwd and project matching
why: Global dashboard tab failed promotion and PR commands outside repo cwd
date: 2027-01-02
---

- Add `resolveLocalRepoCwd()` in `targets.ts` skipping `__default__`, preferring registered local `git-forge` `rootPath` then local `genba:` spaces before tab `cwd`.
- Route both `localExec` and local `execTarget` in `main.ts` through `resolveLocalRepoCwd()` so promotion, locks, labels, inbox, and PR previews run inside the real repo.
- Add `isPlaceholderProject()` and `matchFallbackProject()` in `remote-url.ts` so machines without `configJson.remoteUrl` still match real registered projects (skipping `__default__`).
- Add unit tests in `targets.test.ts` and `remote-url.test.ts`.
