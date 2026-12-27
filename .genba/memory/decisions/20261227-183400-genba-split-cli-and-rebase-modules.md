---
scope: genba/cli
summary: Split CLI router, rebase setup, and doctor probes with Zod validation
why: Reduce oversized multi-responsibility files in apps/genba and replace unsafe type assertions with Zod schemas
date: 2026-12-27
tags: [refactor, genba, cli]
---

- Extracted command table and `USAGE` from `apps/genba/src/cli/main.ts` into `apps/genba/src/cli/commands-registry.ts` with proper declaration order
- Extracted line synthesis, target resolution, dry-run formatting, and conflict order construction from `apps/genba/src/standalone/rebase.ts` into `apps/genba/src/standalone/rebase-setup.ts`
- Extracted `herdrCheck`, `templateCheck`, and `buildChecks` from `apps/genba/src/cli/services/doctor-probes.ts` into `apps/genba/src/cli/services/doctor-env-probes.ts`
- Replaced unsafe `as` casts with Zod schemas in `assets.ts`, `doctor.ts`, `doctor-env-probes.ts`, and `rebase-setup.ts`, and removed redundant JSDoc comments
