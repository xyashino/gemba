---
scope: repo
summary: Add fail-closed dependency audit gate and workspace clean scripts
why: Block known dependency vulnerabilities in pre-commit and CI and provide standard workspace cleanup and dependency checks
date: 2026-12-27
tags: [security, ci, tooling]
---

- Added fail-closed `scripts/audit.mjs` (`bun run audit:check`) failing on any reported vulnerability or unreadable `bun audit --json` output
- Wired `bun run audit:check` into `.husky/pre-commit` and `.github/workflows/pr-ci.yml`
- Upgraded `hono` in root `workspaces.catalog` from `4.13.14` to `4.13.28` to resolve 6 reported advisories
- Added `clean:modules`, `clean:turbo`, `clean:all`, `clean:install`, and `check-deps` scripts in root `package.json` and `scripts/clean-*.sh`
