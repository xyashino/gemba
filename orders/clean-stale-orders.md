---
title: Remove stale herdr-core and templates-sync order files
line: fast
type: chore
priority: medium
plan: incremental-memory
---

## Objective

Remove the five obsolete order files from `orders/` so `genba orders import` only picks up active work orders.

## Context

- `orders/` currently contains five stale files from completed or dropped `herdr-core` work:
  - `orders/cell-herdr-template-compiler.md`
  - `orders/genba-templates-sync-command.md`
  - `orders/herdr-core-rename-app-spaces.md`
  - `orders/runners-interactive-launch-profiles.md`
  - `orders/smoke-test-herdr-core-labels.md`
- `deliver` removes `orders/clean-stale-orders.md` itself on delivery; do not delete other active order files in `orders/`.

## Requirements

- Delete only these five tracked files from `orders/`:
  - `orders/cell-herdr-template-compiler.md`
  - `orders/genba-templates-sync-command.md`
  - `orders/herdr-core-rename-app-spaces.md`
  - `orders/runners-interactive-launch-profiles.md`
  - `orders/smoke-test-herdr-core-labels.md`
- Leave all other files in `orders/` intact.
- Add one ADR entry in `.genba/memory/decisions/` following `.agents/rules/decision-log.md`.

## Out of scope

- Any code, config, role, or line changes outside removing the five files and adding the ADR entry.

## Done when

- [ ] None of the five listed files exist in `orders/`
- [ ] Other active files in `orders/` remain untouched
- [ ] One valid ADR entry exists in `.genba/memory/decisions/`
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
