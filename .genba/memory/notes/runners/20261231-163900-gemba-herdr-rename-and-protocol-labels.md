---
title: apps/gemba-herdr rename and preserved genba protocol labels
summary: "apps/genba-herdr moved to apps/gemba-herdr with gemba-* mods/assets while preserving genba: space prefixes, genba:host:, genba:order, and genba terminal labels"
sources:
  - apps/gemba-herdr/package.json
  - apps/gemba-herdr/oxlint.config.ts
  - apps/gemba-herdr/src/shared/domain/gemba-space.ts
  - apps/gemba-herdr/src/modules/gemba-dashboard/domain/plans.ts
  - apps/gemba-herdr/src/modules/sheet-side-gemba/domain/gemba-spaces.ts
  - apps/gemba-herdr/src/modules/sheet-side-gemba/domain/gemba-agents.ts
  - apps/gemba-herdr/src/modules/gemba-auto-rename/configuration/constraints.ts
  - apps/gemba-herdr/src/modules/gemba-auto-rename/domain/planner.ts
paths:
  - apps/gemba-herdr/**
verifiedAt: aac3c89
---

# apps/gemba-herdr rename and preserved genba protocol labels

Updates paths and package names from [Standalone apps/genba-herdr](./20261230-230734-genba-herdr-standalone-app.md). See [ADR 20261231-163500-gemba-rename-app-packages-urls](../../decisions/20261231-163500-gemba-rename-app-packages-urls.md).

- App lives at `apps/gemba-herdr` (`@repo/gemba-herdr`, bin `gemba-herdr`).
- Mods, module dirs, and logo renamed to `gemba-auto-rename`, `gemba-dashboard` (`art/gemba-logo.svg`), `sheet-side-gemba`, and `sheet-tabs-gemba`.
- `apps/gemba-herdr/oxlint.config.ts` forbids `@repo/gemba-core`, `@repo/factory`, and `@repo/cell`.
- Pitfall: do not blindly rename remaining `genba` strings inside `apps/gemba-herdr`. Live protocol identifiers intentionally stay `genba`:
  - Space prefix `genba:` (`src/shared/domain/gemba-space.ts`) and dashboard space `genba:<machine>:dashboard` (`sheet-side-gemba/domain/gemba-spaces.ts`)
  - Forge/host labels `genba:order` and `genba:host:` (`gemba-dashboard/domain/plans.ts`)
  - Terminal labels `genba: true` / `labels.genba === 'true'`, `genba_workspace`, and `genba_tab` (`sheet-side-gemba/domain/gemba-agents.ts`, `gemba-auto-rename/configuration/constraints.ts`, `gemba-auto-rename/domain/planner.ts`)
