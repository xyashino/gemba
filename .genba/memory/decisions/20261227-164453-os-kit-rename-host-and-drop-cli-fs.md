---
scope: os-kit
summary: Rename packages/host to packages/os-kit and drop CliDeps fs
why: Align Layer-0 package name with *-kit convention and remove unused FsPort indirection from apps/genba CLI
date: 2026-12-27
---

- Renamed `packages/host` (`@repo/host`) to `packages/os-kit` (`@repo/os-kit`) and updated imports, deps, ESLint rules, vitest globalSetup, docs, and `bun.lock`
- Added `os-kit` to allowed `decision-log` scopes in `.nitpick/config.ts` and synced generated agent docs
- Removed `fs`, `readTextIfPresent`, `realpath`, and `realpathOf` from `apps/genba` `CliDeps`
  - Added shared `readTextIfPresent`, `listSorted`, and `filesAt` helpers in `apps/genba/src/cli/fs.ts`
  - Switched CLI and standalone callers to `node:fs` and `@repo/os-kit/fs/write-text`
  - Dropped `FsPort` parameter from `timelineReader`
  - Kept `createNodeFs()` only at `@repo/cell` (`doctor-probes.ts`) and `@repo/factory` (`standalone/main.ts`) boundaries
- Updated CLI test fixtures to construct `CliDeps` without `fs`, `readTextIfPresent`, or `realpath`
