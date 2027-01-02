---
title: Genba Knowledge Index
summary: Single engineering reference map for architecture, boundaries, lines, orders, forge delivery, and memory
paths:
  - apps/**
  - packages/**
  - docs/README.md
  - .nitpick/**
sources:
  - docs/README.md
  - .nitpick/entry.md
  - packages/cell/src/runtime/station-operator.ts
verifiedAt: d712ba2
---

# Genba Knowledge

Single compiled engineering reference for `gemba` (`gc` CLI). [docs/README.md](../../../docs/README.md) keeps user intro and glossary; pages here hold full technical detail, pitfalls, and invariants.

| Folder       | Question it answers                      |
| :----------- | :--------------------------------------- |
| `knowledge/` | How system works now                     |
| `notes/`     | What single fact or pitfall to remember  |
| `decisions/` | Why choice was made (one ADR per change) |

Only `knowledge/` pages appear in `## Memory` prompts; search `notes/` and `decisions/` on demand.

## Pages

- [Architecture and Tooling](./architecture.md) - Single-binary model, workspace layout (`apps/gemba-core`, `apps/gemba-herdr`, `packages/factory-client`), multi-machine Herdr dashboard, package graph, Oxlint import walls, nitpick/test/build pitfalls, Windows paths, `gc update`
- [Runtime & Domain Boundaries](./boundaries.md) - Orthogonal axes, multi-project host pool, worktree/workspace adapters, ownership matrix, `@repo/forge` split, topology, seam contracts, hard invariants
- [Lines, Roles, and Cell Runtime](./lines-and-roles.md) - `.genba/config.json`, lines, `ROLE.md` contract, live guards, `--once`, random Cell IDs, scale draining, mechanic/doctor, operator verbs, run archiving, `gc clean`
- [Forge Delivery and Safety](./forge-delivery-and-safety.md) - PR/MR template grammar, delivered body, human edits, size limits, blocked handoff, secret scanning, `gh`/`glab` PR and issue quirks
- [Order Lifecycle and Factory](./order-lifecycle.md) - Issue-backed orders, multi-VPS claim locks, projects registry (`PATCH` + `remoteUrl` backfill), global Cell pool scheduler, health/snapshot (`version` + `projects`), SSH tunnel, parent gating, cascade cancel, `gc sync`, `gc checks`, `gc rebase`, `gc stats`, events outbox and SSE replay
- [Memory and Kaizen](./memory-and-kaizen.md) - Memory layers, `manifest.memory` flags, prompt injection, append-only in-MR `kaizen`, `gc memory consolidate`, `gc doctor` checks
- [Migration Plan](./migration.md) - Phased port status from `software-factory`
