---
scope: nitpick
summary: Add explicit-activation release-genba skill
why: Standardize cutting GitHub Releases from main via release.yml without manual release mistakes or tag moves
date: 2026-12-28
sources:
  - .github/workflows/release.yml
  - apps/genba/package.json
  - .nitpick/config.ts
tags: [nitpick, skills, release]
---

- Added `.nitpick/skills/release-genba/SKILL.md` with explicit-only activation matching existing skill conventions
- Covers preconditions, semver version selection, package.json bump and annotated tag, push, workflow watch and 6-asset check, and report
- Documents `workflow_dispatch` builds artifacts only and forbids force-pushing or moving existing `v*` tags
- Registered `'release-genba'` in `.nitpick/config.ts` between `'plan-requirements'` and `'setup-genba'`
- Regenerated `.agents/` and `.claude/` via `bun run nitpick:sync`
