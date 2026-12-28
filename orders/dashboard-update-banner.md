---
title: Add one-click release update button to genba-dashboard header
line: standard
type: feat
priority: low
depends_on: cli-release-self-update
---

## Objective

Show a non-intrusive `Update to vX.Y.Z` button in the `genba-dashboard` header whenever `genba update --check --json` reports a newer GitHub Release, and let users trigger `genba update` with confirmation directly from the dashboard.

## Context

- `cli-release-self-update` adds `genba update --check --json` returning `{ current, latest, updateAvailable, url }` and release self-update support in `genba update`.
- `packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/header.ts` renders the version badge and global action buttons using `confirmButton`.

## Requirements

- Add `checkUpdate()` (`genba update --check --json`) to `integration/repository.ts` and `parseUpdateCheck()` to `integration/mappers.ts`.
- Store `updateInfo: { current: string | null; latest: string; url?: string } | null` in `core/store.ts`.
- Check for updates once on initial dashboard load (and on manual Refresh, throttled so 10s background polls do not hammer the GitHub API).
- When `updateInfo` indicates a newer release is available, render a two-step `confirmButton` in `presentation/header.ts` (`Update vX.Y.Z` -> `Confirm update?`) that runs `facade.act('Update', ['update'], notify)` with an appropriate timeout (60s) and clears `updateInfo` on success.
- Add unit tests in `packages/herdr-genba-mod/src/modules/genba-dashboard/__tests__/` for `parseUpdateCheck`, update check throttling, and triggering update.
- Add one ADR entry in `.genba/memory/decisions/`.

## Done when

- [ ] Dashboard checks `genba update --check --json` on load without polling GitHub every 10s
- [ ] Header shows `Update vX.Y.Z` confirm button only when a newer release exists
- [ ] Confirming runs `genba update` and refreshes the dashboard version on completion
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
