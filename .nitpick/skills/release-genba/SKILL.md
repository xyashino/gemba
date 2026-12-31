---
name: release-genba
description: "Cut a Genba GitHub Release from main by verifying preconditions, bumping apps/genba-core/package.json if needed, tagging v<version>, pushing, and verifying .github/workflows/release.yml assets. ONLY activate when the user explicitly asks (e.g. 'use release-genba', 'release genba', 'cut a release'). Never activate automatically."
---

# Release Genba

## Activation

Explicit ask only. Never start a release on your own.

## Rules

- Explicit ask only. Stop if user has not asked to release.
- Never force-push (`--force`, `--force-with-lease`) or move/delete an existing `v*` tag.
- Never create the GitHub Release manually unless recovering a failed `publish` job.
- Confirm target version (`v<version>`) and commit SHA with user before committing, tagging, or pushing.
- Never log in for the user (`gh auth login`). Report auth status as pass/fail only. Never print tokens.
- Never use `--no-verify`. Fix any failing hook or check first.
- `workflow_dispatch` on `.github/workflows/release.yml` builds artifacts only; it does not publish a GitHub Release.

## 1. Preconditions

Run checks and report results. Stop if any fail:

```sh
git branch --show-current
git status -s
git fetch origin --tags
git rev-parse HEAD
git rev-parse origin/main
gh auth status
git describe --tags --abbrev=0 --match 'v*'
git log "$(git describe --tags --abbrev=0 --match 'v*')..HEAD" --oneline
```

- Branch must be `main`.
- Working tree must be clean.
- `HEAD` must equal `origin/main`.
- `gh auth status` must pass.
- List commits since latest `v*` tag.

## 2. Version selection

- Read `version` from `apps/genba-core/package.json` (no leading `v`).
- Suggest next semver from commits since latest `v*` tag:
  - `major`: breaking change (`!` or `BREAKING CHANGE`)
  - `minor`: new `feat`
  - `patch`: fixes/chores/docs only
- Confirm target `v<version>` with user.
- Verify tag does not exist locally or on `origin`:

```sh
git tag -l "v<version>"
git ls-remote --tags origin "refs/tags/v<version>"
```

If either prints a match, stop and pick another version.

## 3. Bump and tag

- If `apps/genba-core/package.json` `version` differs from `<version>`:
  1. Update `version` in `apps/genba-core/package.json` (no leading `v`).
  2. Add one decision entry in `.genba/memory/decisions/` per `.agents/rules/decision-log.md`.
  3. Run `bun run nitpick:check` and `bun run ci:verify`. Fix any failure before proceeding.
  4. Confirm commit contents and target commit SHA with user.
  5. Commit per `.agents/rules/rich-commit.md` (e.g. `chore(genba): bump version to <version>`).
  6. If `main` is protected, open a branch and PR, wait for merge, then checkout `main` and pull fast-forward so `HEAD` matches `origin/main`.
- Confirm target `v<version>` and `git rev-parse HEAD` with user.
- Create annotated tag:

```sh
git tag -a "v<version>" -m "v<version>"
```

## 4. Push

- Push `main` (only if bumped directly on `main`) and tag `v<version>`:

```sh
git push origin main
git push origin "v<version>"
```

- Omit `git push origin main` if `apps/genba-core/package.json` was unchanged or merged via PR.
- Push triggers `.github/workflows/release.yml` on tag `v*`, which compiles 5 binaries, writes `SHA256SUMS`, and runs:
  `gh release create "$TAG" --repo "$GITHUB_REPOSITORY" --title "$TAG" --generate-notes --verify-tag`

## 5. Watch and verify

```sh
gh run list --workflow release.yml --limit 5
gh run watch <run-id> --exit-status
gh release view "v<version>"
```

Confirm all 6 assets are attached to the release:

- `gc-linux-x64`
- `gc-linux-arm64`
- `gc-darwin-arm64`
- `gc-darwin-x64`
- `gc-windows-x64.exe`
- `SHA256SUMS`

If `publish` fails after all `build` jobs succeed, report the failure and ask before running any manual recovery.

## 6. Report

- Tag: `v<version>`
- Commit SHA (tagged commit)
- Release URL
- Workflow run ID and result
- Any failures, skipped steps, or follow-ups
