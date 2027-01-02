---
title: herdr Overall per-machine Update button and parser invariants
summary: updateMachine runs gc update --json via shared runOnTarget executor with 120s timeout, handles JSON/text outcomes and partial restart failures, and gates offline/needs_login cards
sources:
  - apps/gemba-herdr/src/modules/gemba-dashboard/configuration/constraints.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/integration/mappers.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/actions/machine-actions.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/facade.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/main.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/overall-view.ts
  - .genba/memory/decisions/20270102-142057-gemba-add-overall-update-button.md
paths:
  - apps/gemba-herdr/src/modules/gemba-dashboard/**
verifiedAt: 5cf206d
---

# herdr Overall per-machine Update button and parser invariants

- **Target executor** (`presentation/main.ts`, `configuration/constraints.ts`): `startServer` and `updateServer` share `runOnTarget(target, args, timeout)` running `exec('gc', args, { timeout, on, cwd })`. `updateServer` uses `['update', '--json']` and `UPDATE_TIMEOUT_MS = 120000` (binary download + `SHA256SUMS`). Updates never run over HTTP in `packages/factory` and no global header button exists.
- **Outcome parser** (`integration/mappers.ts`): `parseUpdateOutcome(label, code, stdout, stderr)` handles both JSON and plain-text output from `gc update --json`:
  - `up_to_date`, `updated === false`, or `updateAvailable === false` -> `upToDate: true`, `shouldRefresh: true`.
  - `busy` or `refused` -> `error: true`, `shouldRefresh: false`.
  - Non-zero exit -> `error: true`, sets `shouldRefresh: true` only when `PARTIAL_UPDATE_RE` matches (`binary updated|restart|server stopped`) so post-binary-swap restart failures still refresh machine state.
- **Refresh vs reconnect** (`core/actions/machine-actions.ts`, `core/facade.ts`): `updateMachine` skips `machine_offline` and `needs_login`, sets `busy = 'Update'`, calls `refreshMachine(..., { forceSnapshot: true })` when `upToDate` (avoids reconnect), and calls `connectMachine` on updates or partial restart errors. Projects `session.error` only when `machineId === machineIdOf(activeTarget().machine)`.
- **UI gating** (`presentation/overall-view.ts`): `confirmButton` (`machine-update-${session.id}`, `Update` -> `Confirm update?`) disables when `busy || isMachineGated(session.connection)`.
- **Pitfall (audit rejection)**: In `integration/mappers.ts`, keep strict declaration order (constants -> types/interfaces -> private helpers like `firstString` -> exported functions); placing a private helper after an exported function fails audit.
- **Related**: [Overall tab and machine controls](./20270102-124730-herdr-overall-tab-and-machine-controls.md) and [decision](../../decisions/20270102-142057-gemba-add-overall-update-button.md).
