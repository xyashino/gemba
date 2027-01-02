---
scope: gemba/herdr
summary: Add per-machine Update button on Overall tab cards
why: Let users run gc update per machine with confirmation and refreshed version without global HTTP updates
date: 2027-01-02
sources:
  - apps/gemba-herdr/src/modules/gemba-dashboard/configuration/constraints.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/integration/mappers.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/actions/machine-actions.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/facade.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/main.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/overall-view.ts
---

- Added `UPDATE_TIMEOUT_MS` (120s) for release binary download and SHA256 verification.
- Added `parseUpdateOutcome` in `mappers.ts` supporting both JSON and plain-text `gc update --json` output (updated, up-to-date, busy/refused, non-zero errors, and partial-update restart failures).
- Added `updateMachine` in `machine-actions.ts` and `facade.ts`.
  - Refuses execution when `machine_offline` or `needs_login` and scopes `busy = 'Update'`.
  - Refreshes or reconnects only the target machine afterward and preserves error hints on partial restart failures.
- Wired `updateServer` in `presentation/main.ts` to run `gc update --json` via `exec` targeting the specific machine and cwd.
- Added two-click `confirmButton` (`Update` -> `Confirm update?`) to every machine card header in `overall-view.ts`, disabled when busy or gated (`machine_offline` / `needs_login`).
- Kept `header.ts` and `packages/factory` unchanged.
