---
scope: repo
summary: Add Windows PowerShell release installer script
why: Let Windows users install genba-windows-x64.exe with checksum verification and PATH setup in one command
date: 2026-12-28
tags: [windows, installer, release]
---

- Added `scripts/install-release.ps1` matching `GENBA_VERSION` and `GENBA_RELEASE_BASE_URL` overrides from `scripts/install-release.sh`
- Defaults install directory to `$env:LOCALAPPDATA\genba` with `$env:GENBA_INSTALL_DIR` override
- Downloads `genba-windows-x64.exe` and `SHA256SUMS` to a temp directory, verifies SHA-256 via `Get-FileHash`, and throws on missing entry or mismatch
- Stages `genba.exe` in the target directory before `Move-Item -Force` and cleans up temp/staging files in `finally`
- Appends the install directory to user `PATH` if absent and prints a note to open a new terminal
- Documented the PowerShell one-liner in `README.md` and `.nitpick/skills/setup-genba/SKILL.md`
