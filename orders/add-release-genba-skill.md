---
title: Add release-genba skill for cutting GitHub Releases from main
line: fast
type: chore
priority: low
---

## Objective

Add an explicit-activation `release-genba` skill under `.nitpick/skills/release-genba/` that guides releasing Genba from `main` via `.github/workflows/release.yml` and sync the generated agent docs.

## Context

- `.github/workflows/release.yml` triggers on `push` tags matching `v*` and publishes a GitHub Release with `gh release create "$TAG" --repo "$GITHUB_REPOSITORY" --title "$TAG" --generate-notes --verify-tag` containing 5 binaries (`genba-linux-x64`, `genba-linux-arm64`, `genba-darwin-arm64`, `genba-darwin-x64`, `genba-windows-x64.exe`) and `SHA256SUMS`.
- `workflow_dispatch` on `.github/workflows/release.yml` builds artifacts only; it does not publish a GitHub Release.
- `apps/genba/package.json` holds the matching `version` field (without leading `v`; currently `0.1.1`, matching annotated tag `v0.1.1`).
- `.nitpick/` is the source of truth for skills; `.nitpick/config.ts` registers each skill in the `skills` map; `bun run nitpick:sync` regenerates `.agents/` and `.claude/`.
- Existing explicit-activation skills in `.nitpick/skills/` (such as `setup-genba/SKILL.md` and `create-order/SKILL.md`) define frontmatter with `name` and `description` specifying explicit triggers and "Never activate automatically."

## Requirements

### 1. Skill file

- Create `.nitpick/skills/release-genba/SKILL.md` with YAML frontmatter (`name: release-genba` and explicit-only `description`).
- Cover these steps:
  1. **Preconditions**: verify branch is `main`, clean working tree, `HEAD` matches `origin/main`, `gh auth status` passes, and list commits since latest `v*` tag.
  2. **Version selection**: read `apps/genba/package.json` version, suggest next semver (patch/minor/major from commits), confirm target `v<version>` with the user, and verify the tag does not already exist locally or on `origin`.
  3. **Bump and tag**: if `apps/genba/package.json` differs from `<version>`, update it, add a decision log entry, run `bun run nitpick:check` and `bun run ci:verify`, commit per `rich-commit` (or open/merge a PR if `main` is protected), then create annotated tag `git tag -a "v<version>" -m "v<version>"`.
  4. **Push**: push `main` (if bumped) and `v<version>`.
  5. **Watch and verify**: run `gh run list --workflow release.yml`, `gh run watch <run-id> --exit-status`, and `gh release view "v<version>"` to confirm all 6 assets are attached.
  6. **Report**: tag, commit SHA, release URL, workflow result, and any failures.
- Rules: explicit ask only, never force-push/move an existing `v*` tag, never create the GitHub Release manually unless recovering a failed `publish` job, confirm version and commit SHA before committing/tagging/pushing.

### 2. Register and sync

- Register `'release-genba': { source: './skills/release-genba' }` in `.nitpick/config.ts` in alphabetical order between `plan-requirements` and `setup-genba`.
- Run `bun run nitpick:sync` to regenerate `.agents/` and `.claude/`.

## Out of scope

- Changing `.github/workflows/release.yml` or any release scripts.
- Cutting an actual release or creating any git tag.

## Done when

- [ ] `.nitpick/skills/release-genba/SKILL.md` exists with explicit-only activation and steps 1-6 above
- [ ] `.nitpick/config.ts` registers `'release-genba'`
- [ ] `bun run nitpick:sync` runs cleanly and generates `.agents/skills/release-genba/SKILL.md`
- [ ] One ADR entry added in `.genba/memory/decisions/`
- [ ] `bun run nitpick:check` passes
- [ ] `bun run ci:verify` passes
