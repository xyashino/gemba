---
scope: ci
summary: Pass GENBA_VERSION in release workflow and update setup docs
why: Published release binaries must report real version instead of dev and setup docs should point to install-release.sh
date: 2026-12-28
tags: [release, ci, binary]
---

- Pass `--define GENBA_VERSION` in `.github/workflows/release.yml` from tag name (stripping leading `v`) or `apps/genba/package.json` on `workflow_dispatch`
- Run `--version` alongside `--help` in release smoke check
- Update `.nitpick/skills/setup-genba/SKILL.md` to document `install-release.sh` for no-repo installs
