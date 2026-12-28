---
title: Support GitHub Release self-update and --check in genba update
line: standard
type: feat
priority: high
---

## Objective

Extend `genba update` so binary-installed users (without a local Genba git checkout) can check for and install newer GitHub Releases, verify `SHA256SUMS`, replace the running binary, and restart an idle daemon.

## Context

- `apps/genba/src/cli/commands/update.ts` currently requires `deps.sourceDir` (or `--repo` / `GENBA_REPO`) and rebuilds from a local git checkout.
- Release binaries are compiled with `GENBA_SOURCE_DIR=""` in `.github/workflows/release.yml`, so `deps.sourceDir` is `null` on released binaries while `deps.version` holds the semver string (e.g. `0.1.1`).
- GitHub Releases live at `https://github.com/xyashino/genba/releases` with assets `genba-linux-x64`, `genba-linux-arm64`, `genba-darwin-arm64`, `genba-darwin-x64`, `genba-windows-x64.exe`, and `SHA256SUMS`.
- `apps/genba/src/cli/commands-registry.ts` defines CLI flags and `USAGE`.

## Requirements

- Add `--check` and `--json` options to `genba update` in `apps/genba/src/cli/commands-registry.ts` and `apps/genba/src/cli/commands/update.ts`:
  - `genba update --check [--json]` queries the latest GitHub Release tag (overridable via `GENBA_RELEASE_API_URL` or injected fetcher in `CliDeps` for deterministic tests) and reports `{ current, latest, updateAvailable, url }`.
- When `genba update` runs without `--repo` / `GENBA_REPO` and `deps.sourceDir === null`:
  - Resolve target asset name from `process.platform` and `process.arch` (`linux-x64`, `linux-arm64`, `darwin-arm64`, `darwin-x64`, `windows-x64.exe`); fail with `CliError` on unsupported platforms.
  - Fetch latest release metadata; if `latest === deps.version` and `!force`, print up-to-date message and exit `0`.
  - Download both the binary asset and `SHA256SUMS` into a temporary directory, verify SHA-256 checksum before replacing `deps.binaryPath`, and refuse installation on checksum mismatch.
  - Replace `deps.binaryPath` atomically (handle Windows `.exe` rename safely by moving the old binary to `.old` before moving `.new` into place).
  - Reload an idle daemon with the same cell count (preserving existing `--force` and `--no-restart` semantics).
- Keep existing local git checkout update behavior unchanged when `deps.sourceDir !== null` or `--repo` / `GENBA_REPO` is passed.
- Add black-box unit tests in `apps/genba/src/__tests__/update.test.ts` covering `--check --json`, release download + checksum verification, checksum mismatch refusal, already-up-to-date no-op, and partial failure recovery.
- Add one ADR entry in `.genba/memory/decisions/`.

## Out of scope

- Private repository authentication tokens.
- Auto-updating on a background timer.

## Done when

- [ ] `genba update --check --json` returns current version, latest release version, and `updateAvailable`
- [ ] `genba update` updates a release-installed binary (`sourceDir === null`) with SHA-256 verification and reloads an idle daemon
- [ ] Checksum mismatch aborts without modifying the installed binary
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
