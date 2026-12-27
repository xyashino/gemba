---
scope: repo/orders
summary: Add Phase A incremental repo memory work orders
why: Split append-only in-MR memory capture from single-writer consolidation so parallel PRs across machines avoid knowledge merge conflicts
date: 2026-12-27
sources:
  - orders/clean-stale-orders.md
  - orders/kaizen-append-only-memory.md
  - orders/genba-memory-consolidate.md
tags: [orders, memory, kaizen]
---

- Added `orders/clean-stale-orders.md` on `fast` line to remove the five obsolete `herdr-core` and `herdr-templates-sync` order files
- Added `orders/kaizen-append-only-memory.md` on `standard` line to enforce append-only `notes/` and `decisions/` writes in `kaizen`, forbid `knowledge/` edits inside order PRs, and index matching `notes/` in `## Memory` prompts
- Added `orders/genba-memory-consolidate.md` on `standard` line (chained via `depends_on: kaizen-append-only-memory`) to introduce `genba memory consolidate`, built-in `consolidator` role, and `memory-consolidate` line
