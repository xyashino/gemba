---
scope: gemba
summary: Rename app, packages, URLs, mods, and docs from Genba to Gemba
why: Match moved xyashino/gemba repo and Gemba product name without breaking live runtime contracts
date: 2026-12-31
---

- Renamed root package to `gemba`, `apps/genba-core` to `apps/gemba-core` (`@repo/gemba-core`), and `apps/genba-herdr` to `apps/gemba-herdr` (`@repo/gemba-herdr`, bin `gemba-herdr`)
- Updated `turbo.json`, `oxlint.config.ts` import walls across core/herdr/cell/factory, `vitest.config.ts`, `doctor-env-probes.ts`, and `bun.lock`
- Updated release/install/update URLs and paths (`xyashino/genba` to `xyashino/gemba`, `apps/genba-core` to `apps/gemba-core`) in `update.ts`, `release.yml`, and `scripts/install*`
- Renamed Herdr mods, art, module directories, TS identifiers, and UI copy (`gemba-auto-rename`, `gemba-dashboard`, `sheet-side-gemba`, `sheet-tabs-gemba`, `gemba-logo.svg`)
- Updated user-facing CLI copy, `README.md`, `docs/README.md`, and `.nitpick/` (keeping `genba` alongside `gemba` in decision-log scopes) and ran `bun run nitpick:sync`
- Preserved `gc` binary name, `.genba/`, `.genba-local/`, `genba:*` forge labels, `GENBA_*` env vars, herdr protocol labels (`genba:`, `genba=true`, `genba_workspace`, `genba_tab`), and historical ADRs
