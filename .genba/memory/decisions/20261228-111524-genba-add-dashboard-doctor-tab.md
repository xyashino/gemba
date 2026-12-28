---
scope: genba/dashboard
summary: Add Doctor health tab backed by genba doctor --json
why: Let users inspect config, runner, forge, daemon, and memory health inside herdr-app
date: 2026-12-28
sources:
  - apps/genba/src/cli/commands/doctor.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/doctor-view.ts
tags: [dashboard, doctor, herdr]
---

- Added `doctor` tab to `TABS` in `configuration/constraints.ts`
- Added `DoctorCheckLevel`, `DoctorCheck`, and `DoctorReport` types matching `genba doctor --json` array output (`ok | warn | fail`)
- Added `getDoctor()` in `integration/repository.ts` and `parseDoctorReport()` in `integration/mappers.ts`
- Stored `doctor` and `loadingDoctor` in `core/store.ts` with `refreshDoctor` on `core/facade.ts`
  - Accepts exit codes `0` and `1` so failing checks render instead of parse error
  - Loads on demand when Doctor tab opens or button is clicked
- Added `presentation/doctor-view.ts` with summary counts, re-run button, and grouped check rows
- Wired red alert count badge on Doctor tab when `failCount > 0`
