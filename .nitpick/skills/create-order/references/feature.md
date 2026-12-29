---
title: <short imperative title>
line: <line from .genba/lines/>
priority: medium
---

## Objective

<1-2 sentences: what the user or system can do after this order.>

## Context

<Why now. Verified facts with paths, existing helpers to reuse, and numbers.>

## Decisions & Do not

- <Locked design choice — why>
- Do not <rejected approach> — <why>

## Edge cases & Invariants

- <Boundary condition, error/recovery path, security or import-boundary invariant>

## Implementation steps

1. <Step with exact file/module path>
2. <Step with exact file/module path>

## Verify first

<Claims not yet checked, as checks the builder runs before coding.>

## Open decisions

<Choice the owner has not made | default taken.>

## Out of scope

<What this order must not touch.>

## Done when

- [ ] <observable behaviour, e.g. "`<command>` prints `<output>`">
- [ ] <observable behaviour>
- [ ] Tests cover each behaviour above through the public interface
- [ ] <repo test command> passes
- [ ] <repo lint command> passes
- [ ] <repo type-check command> passes
