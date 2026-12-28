---
title: herdr genba-dashboard Doctor tab quirks
summary: genba doctor --json returns bare array with ok|warn|fail and exits 1 on failing checks
sources:
  - apps/genba/src/cli/commands/doctor.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/core/actions/refresh.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/integration/mappers.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/presentation/tabs.ts
paths:
  - apps/genba/src/cli/commands/doctor.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/**
verifiedAt: d3a025c
---

# herdr `genba-dashboard` Doctor tab quirks

Related: [Memory and Kaizen](../../knowledge/memory-and-kaizen.md), [herdr genba-dashboard PR preview quirks](./20261227-214804-herdr-dashboard-pr-preview.md).

- `genba doctor --json` prints a bare JSON array of `{ level: 'ok' | 'warn' | 'fail', name, detail }` (not `{ checks: [...] }`; level is `'ok'`, displayed as `pass` badge).
- `runDoctor` returns `EXIT.refused` (`1`) when any check has `level === 'fail'` while still printing valid JSON to stdout.
- `refreshDoctor` accepts exit codes `0` and `1` and parses stdout; other exit codes or malformed JSON surface as an error.
- `genba-dashboard` loads doctor checks on demand when opening the `Doctor` tab or clicking `Re-run doctor` (not polled with queue refresh).
