---
scope: repo
summary: Split runtime hotspots in forge, runners, and cell packages
why: Reduce oversized multi-responsibility files and duplicated PR/issue logic without changing public APIs or runtime behavior
date: 2026-12-27
tags: [refactor, forge, runners, cell]
---

- Extracted shared PR update, issue upsert, and CLI auth helpers into `packages/forge/src/remote-ops.ts`
  - Simplified `packages/forge/src/gh.ts` and `packages/forge/src/glab.ts` to delegate shared orchestration and label creation
- Split `packages/runners/src/herdr-core.ts` into focused modules
  - Moved pure protocol parsing, fact payloads, and sanitization into `packages/runners/src/herdr-core-protocol.ts`
  - Moved optional `herdr-app` rename retries and logs terminal setup into `packages/runners/src/herdr-core-app.ts`
- Split `packages/cell/src/runtime/station-operator.ts` into focused modules
  - Moved blocked/idle-nudge status observation and process-end mapping into `packages/cell/src/runtime/agent-status.ts`
  - Moved preflight checks, prompt assembly, role/station inputs, and checkpointing into `packages/cell/src/runtime/agent-prompt.ts`
  - Deduplicated warm-session teardown and base run spec setup in `runAgent`
- Preserved all exported symbols, module boundaries, and runtime behavior without barrel re-exports
