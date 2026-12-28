---
title: Add machine and repo switcher to genba-dashboard header
line: standard
type: feat
priority: medium
---

## Objective

Allow switching the target machine and repository (`cwd`) directly from the `genba-dashboard` header so one dashboard tab can inspect and control any `.genba/` repo across local and connected remote machines.

## Context

- `packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/main.ts` currently resolves `{ machine, cwd }` statically from `props()` or the first matching space in `spaces()`.
- `packages/herdr-genba-mod/src/modules/genba-dashboard/core/facade.ts` passes `resolveTarget` to `createTargetExecutor`, which routes every `exec()` call to `{ on: machine, cwd }`.
- `herdr` exposes `spaces()` (each with `{ id, name, machine, folder }`) and `machines()`.

## Requirements

- Add `selectedTarget: DashboardTarget | null` to `DashboardState` (`domain/models.ts`) and `selectTarget(target, notify)` to `core/facade.ts`:
  - When `selectedTarget` is set, `resolveTarget()` uses it instead of the default `props()`/`spaces()` fallback.
  - Switching target clears stale `queue`, `inbox`, `incidents`, `stats`, `checksBySlug`, `orderDetails`, `selectedSlug`, and `selectedInboxPath`, then triggers `refresh`.
- Add a pure helper `discoverTargets(spaces)` in `domain/targets.ts` that deduplicates unique `{ machine, cwd, label }` targets from open `herdr` spaces (grouping by machine and showing folder basename).
- Add a compact target selector control in `presentation/header.ts` (replacing the static `machine ?? 'This computer'` text):
  - Clicking opens an inline dropdown/popover listing discovered targets grouped by machine, highlighting the active target.
  - Selecting a target switches `facade.selectTarget(...)` and refreshes all data for that machine/repo.
- Add unit tests in `packages/herdr-genba-mod/src/modules/genba-dashboard/__tests__/` for `discoverTargets` and `facade.selectTarget` state reset + refresh.
- Add one ADR entry in `.genba/memory/decisions/`.

## Done when

- [ ] Dashboard header displays the active machine and repo name and lets the user switch between discovered machine/repo targets
- [ ] Switching target resets previous repo state and reloads queue, inbox, incidents, stats, and checks for the new target
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
