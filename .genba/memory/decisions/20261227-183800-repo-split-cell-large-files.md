---
scope: repo
summary: Split remaining large runtime and domain modules in packages/cell
why: Break up 400-500 line files in packages/cell into focused single-responsibility modules without changing public APIs
date: 2026-12-27
tags: [refactor, cell]
---

- Extracted delivery fact gathering and branch push helpers from `packages/cell/src/runtime/station-deliver.ts` into `packages/cell/src/runtime/deliver-facts.ts`
- Extracted run archiving, failure recording, and run summary writing from `packages/cell/src/runtime/loop.ts` into `packages/cell/src/runtime/loop-archive.ts`
- Extracted PR template scanner and verification validator from `packages/cell/src/domain/pr-template.ts` into `packages/cell/src/domain/pr-template-parser.ts`
- Extracted markdown section formatters from `packages/cell/src/domain/pr-body.ts` into `packages/cell/src/domain/pr-body-format.ts`
- Preserved all exported symbols, domain purity boundaries, and behavior without barrel re-exports
