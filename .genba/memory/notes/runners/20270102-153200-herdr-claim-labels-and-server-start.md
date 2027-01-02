---
title: herdr local claim-labels module and server start invocation
summary: gemba-dashboard centralizes lock/label constants in domain/claim-labels.ts (cannot import @repo/line) and invokes ['server', 'start'] consistently
sources:
  - apps/gemba-herdr/src/modules/gemba-dashboard/domain/claim-labels.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/domain/plans.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/actions/promote.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/integration/repository.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/main.ts
paths:
  - apps/gemba-herdr/src/modules/gemba-dashboard/domain/claim-labels.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/domain/plans.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/core/actions/promote.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/integration/repository.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/presentation/main.ts
verifiedAt: 1167e56
---

# herdr local claim-labels module and server start invocation

- `apps/gemba-herdr/src/modules/gemba-dashboard/domain/claim-labels.ts` owns `LOCK_REF_PREFIX`, `HOST_LABEL_PREFIX`, `PLAN_LABEL_PREFIX`, `QUEUED_LABEL`, `ACTIVE_STATUS_REMOVALS`, and `normalizeLockRef`, shared by `plans.ts`, `promote.ts`, and `repository.ts`.
- Boundary constraint: `apps/gemba-herdr` and Layer 0 `packages/forge` cannot import Layer 1 `@repo/line`, so these constants stay local to `gemba-dashboard` instead of importing `@repo/line/claim-labels`.
- `presentation/main.ts` banner `Start` buttons call `['server', 'start']` instead of legacy `['start']`.
- Related: [global queue and promotion](./20270102-125639-herdr-global-queue-and-promotion.md), [ADR 20270102-152629-gemba-unify-daemon-and-labels](../../decisions/20270102-152629-gemba-unify-daemon-and-labels.md).
