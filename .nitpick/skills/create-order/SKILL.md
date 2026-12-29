---
name: create-order
description: "Creates GitHub/GitLab Issue work orders via genba orders create: correct YAML frontmatter, genba:order label, one #<n> parent, verified facts, self-contained body. ONLY activate when explicitly asked to create an order (e.g. 'create an order', 'write an order', 'use create-order'). Never activate automatically."
---

# Create Order

## Activation

Explicit only. Run when the user asks to create a work order or names this skill. Never during implementation, planning chat or code questions.

## What an order is

One GitHub or GitLab Issue labeled `genba:order` (configurable via `orders.label` in `.genba/config.json`). Create it with `genba orders create` (add `--import` to queue immediately) or import existing labeled issues with `genba orders import`. Genba queues it and a builder agent runs the body on a line. The builder sees the body only, not this chat. So the issue body stands alone: no "as discussed", no "see above", no chat references.

## Format

Issue title = order title. Issue body = YAML frontmatter, blank line, markdown body.

| Key          | Rule                                                                                                                                                                                           |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `slug`       | Optional. Lowercase letters, digits and hyphens, starts with a letter or digit (`^[a-z0-9][a-z0-9-]*$`). No dots, underscores or capitals. Omitted: derived from issue number and title.     |
| `line`       | Name of a file in `.genba/lines/`. Always set it. Omitted: `defaults.line` in `.genba/config.json`, else `standard`.                                                                           |
| `type`       | Optional. Conventional commit type (`feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`). Branch becomes `<type>/<slug>`; omitted uses `genba/<slug>`. |
| `priority`   | `low`, `medium` (default), `high`, `critical`.                                                                                                                                                 |
| `depends_on` | Optional. One parent order as `#<n>` (preferred for issues) or slug. Alias `parent`; `depends_on` wins if both are set.                                                                        |
| `plan`       | Optional. Plan id, free text.                                                                                                                                                                  |
| `status`     | Leave out (defaults to `queued`). Only `queued` orders are imported.                                                                                                                           |

- Create command: `genba orders create --title "<title>" --line <line> --priority <priority> [--slug <slug>] [--type <type>] [--parent #<n>] [--import] --body-stdin`.
- Unknown keys are ignored silently. Do not add `model` or `runner`: pick a `line`.
- Edited `queued`/`blocked` orders sync on `genba orders import` (or automatically when `orders.pollIntervalSeconds > 0`).
- `depends_on`: parent must be in the same batch or already imported. No self-parent, no cycle, no duplicate slug in a batch.

## Pick the line

- Read each `description` in `.genba/lines/*.yml` before choosing. Pick the line whose description fits the order.
- Never invent a line name, runner or model. Those live in line files, not in orders.

## Harvest chat context (before drafting)

Before writing an order, sweep the current conversation and extract every concrete detail the builder would otherwise lose:

- **Locked decisions & why**: architecture, ownership boundaries, naming, transport/storage choices, and defaults agreed with the user.
- **Rejected alternatives ("Do not")**: approaches explicitly ruled out and the reason (e.g. why a simpler/common pattern is wrong here). Without this, a fresh builder often re-implements what was already rejected.
- **Edge cases & failure/recovery paths**: offline states, partial external failures, auth/token rotation, retries, concurrency, platform quirks, and backwards compatibility.
- **Exact contracts**: CLI flags, HTTP routes, JSON request/response shapes, state-machine states/transitions, error codes, and file paths.
- **Verified facts & bugs found**: exact file paths, existing helpers to reuse, lint/import boundaries, and bugs uncovered during analysis.

## Facts and checks

- Read only what the facts need: targeted `grep`, `ls`, `package.json`, the files the change touches. No whole-repo scans.
- Checked fact: state it as a fact, with its path.
- Unchecked claim: put it under `Verify first`. Never guess.
- Commands and checks come from the repo (`package.json` scripts, the repo's agent docs). Never invent one.

## Size and chains

- One order = one reviewable change.
- Split a file move from a behaviour change.
- Task list with independent items: one order per item.
- One parent per order. Fan-out is fine. Fan-in is not: chain the issues (`#10` -> `#11` -> `#12`) or merge them into one.
- Large feature: create shared contract issue first, then pass its `#<n>` as `--parent #<n>` / `depends_on: "#<n>"` on consumers.

## Body

- Start with `## Objective`: what is built, fixed or changed, in one or two sentences.
- **Dense, not thin**: cut prose filler, never cut decisions, rejected approaches, edge cases, invariants, or exact contracts.
- Describe observable behaviour in full detail: inputs, outputs, flags, routes, JSON shapes, state transitions, paths, and error cases. No giant code dumps, but include exact schemas/shapes when ambiguity would hurt.
- Include `## Decisions & Do not` whenever design choices or rejected alternatives came up: bullet each locked choice and each explicitly ruled-out approach with a 1-line *why*.
- Include `## Edge cases & Invariants` for boundary conditions, failure/recovery paths, security rules, and repo boundaries (e.g. forbidden imports, lint rules).
- Include `## Implementation steps` for non-trivial orders: short ordered checklist naming the exact files/modules to touch so the builder executes cleanly without guesswork.
- End with `## Done when`: checkable items. Each is a command result or an observable state. Use the repo's own checks.
- Checked facts stated as facts. Unchecked claims under `## Verify first`, written as a check the builder runs before coding.
- Unmade choices under `## Open decisions`, each with the default taken.
- A choice that changes scope or is hard to undo: ask the user before creating the order. Do not create it on a guess.
- `## Out of scope` when a neighbour could creep in. `## Unchanged` is required for refactors.
- Optional sections (`Context`, `Decisions & Do not`, `Edge cases & Invariants`, `Implementation steps`, `Verify first`, `Open decisions`, `Out of scope`, `Unchanged`): delete the heading only when genuinely empty.
- No secrets, tokens, credentials, personal data or real customer data.
- ASCII, dense, no emoji, no filler.

## Templates

| Template                                                                                                                                      | Use for                                                            |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| [feature.md](references/feature.md)                                                                                                           | new behaviour                                                      |
| [bugfix.md](references/bugfix.md)                                                                                                             | wrong behaviour: Reproduction, Expected, Actual                    |
| [refactor.md](references/refactor.md)                                                                                                         | same behaviour, new structure: Unchanged                           |
| [chore.md](references/chore.md)                                                                                                               | docs, config, tooling, dependency bumps                            |
| [set/add-contract.md](references/set/add-contract.md), [set/add-api.md](references/set/add-api.md), [set/add-ui.md](references/set/add-ui.md) | multi-order set: shared contract first, consumers chained after it |

Use the template body with `genba orders create --title "<title>" --line <line> --priority <priority> [--parent #<n>] --body-stdin`. For a set, create each issue in order and wire `--parent #<n>` to the created parent issue number.

## Finish

1. **Cold-reader self-check (before creating)**: re-read the drafted body pretending you have zero memory of this chat. Ask: *"What 2-3 wrong turns could a fresh builder model take?"* Close every ambiguity explicitly in `Decisions & Do not`, `Edge cases & Invariants`, or `Implementation steps` before running `genba orders create`.
2. Create the issue(s) via `genba orders create` (labeled `genba:order`).
3. Verify each issue against Format: title set, `line`, `priority`, `status` (absent or `queued`), `#<n>` parent exists, no cycle, body starts with `## Objective`, `## Done when` present, no chat references, no secrets.
4. Report: issue numbers/URLs created, order of work (parent chain), choices the user should check (defaults, open decisions, unchecked facts).

## Guardrails

- Do not implement or run orders unless the user asks (`--import` only when requested).
- Edit this skill only in `.nitpick/skills/create-order/`, then `bun run nitpick:sync`. `.agents/` is generated.
