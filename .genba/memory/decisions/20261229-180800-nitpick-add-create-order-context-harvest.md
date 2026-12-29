---
scope: nitpick/skills
summary: Add context harvesting and Do-not sections to create-order skill
why: Prevent work orders from losing conversation decisions, rejected approaches, and edge cases when handed to a fresh builder model
date: 2026-12-29
sources:
  - .nitpick/skills/create-order/SKILL.md
  - .nitpick/skills/create-order/references/feature.md
  - .nitpick/skills/create-order/references/refactor.md
  - .nitpick/skills/create-order/references/bugfix.md
tags: [nitpick, create-order, skills, orders]
---

- Add mandatory conversation context-harvesting step before drafting orders in `.nitpick/skills/create-order/SKILL.md`
  - Captures locked design choices, rejected alternatives with reasons, edge cases, failure/recovery paths, and exact contracts
- Add `Decisions & Do not`, `Edge cases & Invariants`, and `Implementation steps` guidance to `SKILL.md` and order templates (`feature.md`, `refactor.md`, `bugfix.md`, `set/*.md`)
- Clarify dense-not-thin writing rule so filler is cut without dropping concrete constraints
- Add pre-publish cold-reader self-check in `Finish` to close ambiguities before running `genba orders create`
- Sync generated `.agents/` skill files with `bun run nitpick:sync`
