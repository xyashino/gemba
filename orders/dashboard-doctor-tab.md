---
title: Add Doctor health tab to genba-dashboard
line: standard
type: feat
priority: medium
---

## Objective

Add a `Doctor` tab in `genba-dashboard` backed by `genba doctor --json` so users can inspect config, runners, forge login, daemon, and memory health directly inside `herdr-app`.

## Context

- `apps/genba/src/cli/commands/doctor.ts` already supports `genba doctor --json`.
- `packages/herdr-genba-mod/src/modules/genba-dashboard/` separates CLI calls into `integration/repository.ts`, JSON parsing into `integration/mappers.ts`, state/actions into `core/`, and GPUI rendering into `presentation/`.

## Verify first

- Inspect the exact JSON schema printed by `genba doctor --json` in `apps/genba/src/cli/commands/doctor.ts` before typing `DoctorReport` in `domain/models.ts`.

## Requirements

- Add `{ id: 'doctor', label: 'Doctor' }` to `TABS` in `configuration/constraints.ts`.
- Add `getDoctor()` to `integration/repository.ts` calling `genba doctor --json` (note: `genba doctor` exits `1` when any check fails while still printing valid JSON to stdout; parse JSON on exit codes `0` and `1`).
- Add `parseDoctorReport` in `integration/mappers.ts` and `DoctorReport` / `DoctorCheck` types in `domain/models.ts`.
- Store `doctor: DoctorReport | null` and `loadingDoctor: boolean` in `core/store.ts`, load on demand when the `Doctor` tab is opened or `Run Doctor` is clicked (plus expose `refreshDoctor` on `core/facade.ts`).
- Create `presentation/doctor-view.ts` showing:
  - Summary header (pass/warn/fail counts) and a `Re-run doctor` button.
  - Grouped list of checks with color-coded status badges (`pass` jade, `warn` gold, `fail` vermilion), check name, and diagnostic message/hint.
- Show a red alert count badge on the `Doctor` tab if any check has status `fail`.
- Add unit tests in `packages/herdr-genba-mod/src/modules/genba-dashboard/__tests__/` for `parseDoctorReport` and `refreshDoctor` (including exit code `1` with valid JSON).
- Add one ADR entry in `.genba/memory/decisions/`.

## Done when

- [ ] `Doctor` tab runs `genba doctor --json` and displays pass/warn/fail checks with diagnostic messages
- [ ] Exit code `1` from `genba doctor --json` renders failing checks rather than a generic parse error
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
