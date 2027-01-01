---
scope: gemba/herdr
summary: Drive Herdr Kanban board from GitHub issues and open PRs
why: Local daemon queue alone hid foreign-host orders and external open PRs from the board
date: 2026-12-31
---

- Added `OpenPrItem`, `openPrs`, `lastOpenPrsAt`, `getOpenPrs`, `unlockOrder`, and `parseOpenPrs` using `gc pr list --state open --json` and `gc order unlock <n> --json`
- Decoupled `getOpenPrs` and `getInbox` refresh on `30000 ms` cadence even when `/api/v1/snapshot` returns `unchanged: true`, guarded by `targetGeneration`
- Added `buildBoardColumns` in `domain/board.ts` driving Awaiting/Queued/Running/Blocked from `inbox.issues` status labels overlaid with local telemetry for current host plus issue-less local orders
- Populated Delivered from all open PRs merged with matching local orders and inbox issues without duplicating `genba:delivered` issues; kept local delivered open PR fallback and History tab
- Updated queue cards, order detail, and PR preview modal for external PRs (numeric `prNumber` preview, slug-only actions hidden/disabled) and foreign-host cards (host badge, disabled cancel, one-click Unlock)
- Updated `facade`, `connection-controller`, `mappers`, `board`, and `queue-view` unit tests
