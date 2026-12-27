---
scope: genba
summary: Add git.issues flag to disable Andon issue creation per repo
why: Repos with GitHub/GitLab Issues disabled hit escalation warnings and failing genba test pr smoke checks
date: 2026-12-27
sources:
  - packages/line/src/manifest.ts
  - packages/cell/src/runtime/station-deliver.ts
  - apps/genba/src/cli/commands/test.ts
tags: [config, forge, andon]
---

- Add `git.issues` boolean (default `true`) to `repoManifestSchema`
  - Existing configs omitting `git.issues` remain valid and default to `true`
  - `genba init` omits `git.issues` to keep generated config minimal
- Skip `forge.upsertAndonIssue` in `runEscalation` when `job.manifest.git.issues === false`
  - Still pushes WIP branch and opens/updates Draft PR when `deliversOf(job)` is true
  - Returns `issueUrl: null` with no warning for the skipped issue
- Skip `forge.upsertAndonIssue` calls in `genba test pr` when `manifest.git.issues` is `false`
  - Checks only PR create/update deduplication
  - Outputs `issueUrl: null` in `--json` mode and PR-only cleanup text otherwise
