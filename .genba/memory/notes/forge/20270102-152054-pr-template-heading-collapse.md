---
title: PR template verification removal and heading drop rule
summary: verification placeholder is now unknown; empty bare placeholder drops its heading even before a non-empty collapsed block
sources:
  - packages/cell/src/domain/pr-template.ts
  - packages/cell/src/domain/pr-template-parser.ts
  - packages/cell/src/domain/pr-body.ts
paths:
  - packages/cell/src/domain/pr-template.ts
  - packages/cell/src/domain/pr-template-parser.ts
  - packages/cell/src/domain/pr-body.ts
verifiedAt: 0b6f6d0
---
# PR template verification removal and heading drop rule

See [Forge Delivery and Safety](../../knowledge/forge-delivery-and-safety.md) and [decision](../../decisions/20270102-151300-gemba-remove-pr-verification-section.md).

- `{{verification}}` is removed from `PLACEHOLDERS` and `DEFAULT_PR_TEMPLATE`; templates containing `{{verification}}` fail validation as `unknown placeholder {{verification}}`, while static `## Verification` headings pass.
- `renderPrTemplate` no longer auto-appends `## Verification`; `verificationProblemsOf`, `VERIFICATION`, `VERIFICATION_TITLE`, and `verificationOf` are deleted.
- When a heading section holds both a bare placeholder (`hasBare`) and a `<details>` collapsed block, an empty bare placeholder removes the heading even when the collapsed block is non-empty; the collapsed block stays rendered.
