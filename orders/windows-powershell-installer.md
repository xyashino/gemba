---
title: Add Windows PowerShell release installer script
line: fast
type: feat
priority: medium
---

## Objective

Add `scripts/install-release.ps1` so Windows users can install the latest `genba` release binary with one PowerShell command, checksum verification, and automatic user `PATH` setup.

## Context

- `scripts/install-release.sh` handles Linux and macOS installs from `https://github.com/xyashino/genba/releases`.
- `.github/workflows/release.yml` publishes `genba-windows-x64.exe` and `SHA256SUMS` on every `v*` tag.
- `README.md` and `.nitpick/skills/setup-genba/SKILL.md` document installation commands.

## Requirements

- Create `scripts/install-release.ps1`:
  - Support optional `$env:GENBA_VERSION` (e.g. `v0.1.1`) and `$env:GENBA_RELEASE_BASE_URL` overrides matching `scripts/install-release.sh`.
  - Default install directory to `$env:LOCALAPPDATA\genba` (overridable via `$env:GENBA_INSTALL_DIR`).
  - Download `genba-windows-x64.exe` and `SHA256SUMS` into a temporary directory, verify SHA-256 via `Get-FileHash -Algorithm SHA256`, and abort with a non-zero exit code on mismatch or missing entry.
  - Install as `genba.exe` atomically (replace existing `genba.exe` safely) and clean up temp files in a `finally` block.
  - Add the install directory to the user `PATH` environment variable if not already present, and print a note to open a new terminal if `PATH` was updated.
- Document the PowerShell one-liner (`irm https://raw.githubusercontent.com/xyashino/genba/main/scripts/install-release.ps1 | iex`) in `README.md` and `.nitpick/skills/setup-genba/SKILL.md`, then run `bun run nitpick:sync`.
- Add one ADR entry in `.genba/memory/decisions/`.

## Done when

- [ ] `scripts/install-release.ps1` downloads `genba-windows-x64.exe` and `SHA256SUMS`, verifies SHA-256, installs `genba.exe`, and updates user `PATH`
- [ ] `README.md` and `.nitpick/skills/setup-genba/SKILL.md` document the Windows install command
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
