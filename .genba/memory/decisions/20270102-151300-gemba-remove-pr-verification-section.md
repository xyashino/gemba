---
scope: gemba
summary: "Remove Verification section from delivered PR/MR body"
why: Keep delivered PR/MR descriptions concise; gate checks still run unchanged
date: 2027-01-02
sources:
  - packages/cell/src/domain/pr-template.ts
  - packages/cell/src/domain/pr-template-parser.ts
  - packages/cell/src/domain/pr-body.ts
  - packages/cell/src/domain/pr-body-format.ts
  - .genba/memory/knowledge/forge-delivery-and-safety.md
tags:
  - forge
  - pr-body
---

- Drop `verification` placeholder and `## Verification` block from `DEFAULT_PR_TEMPLATE` and remove auto-append fallback in `packages/cell/src/domain/pr-template.ts`
- Remove `VERIFICATION`, `VERIFICATION_TITLE`, `holdsVerification`, and `verificationProblemsOf` from `packages/cell/src/domain/pr-template-parser.ts` so templates without `## Verification` pass validation
- Remove `verificationOf` usage from `packages/cell/src/domain/pr-body.ts` and delete unused `verificationOf` helper and dead constants/helpers from `packages/cell/src/domain/pr-body-format.ts`
- Update `pr-template.test.ts`, `pr-body.test.ts`, `forge.test.ts`, and `.genba/memory/knowledge/forge-delivery-and-safety.md`
- Leave quality-gate and check execution unchanged
