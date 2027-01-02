---
title: E2E tests excluded from ci:verify
summary: ci:verify skips test:e2e, so PR body and template changes must update apps/gemba-core/src/__e2e__/e2e.test.ts explicitly
sources:
  - package.json
  - apps/gemba-core/package.json
  - apps/gemba-core/src/__e2e__/e2e.test.ts
paths:
  - apps/gemba-core/src/__e2e__/**
  - package.json
  - apps/gemba-core/package.json
verifiedAt: 0b6f6d0
---
# E2E tests excluded from ci:verify

See [Architecture and Tooling](../../knowledge/architecture.md).

- Root `ci:verify` runs `turbo run //#format:check lint check-types test build --ui=stream`; it omits `test:e2e`.
- `apps/gemba-core` runs E2E separately via `bun run test:e2e` (`vitest.e2e.config.ts`).
- `apps/gemba-core/src/__e2e__/e2e.test.ts` asserts delivered PR/MR body sections and custom PR template placeholders, so green quality gate alone misses regressions there (audit attempt 1 rejected this order for that gap).
