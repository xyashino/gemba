---
scope: genba/cli
summary: Add genba orders publish for local markdown order chains
why: Convert drafted orders/*.md chains into forge issues safely with topological ordering and idempotent retries
date: 2026-12-29
sources:
  - apps/genba/src/cli/services/orders-publish.ts
  - apps/genba/src/cli/services/orders-reader.ts
  - apps/genba/src/cli/commands/orders.ts
  - apps/genba/src/cli/commands-registry.ts
tags: [cli, orders, forge]
---

- Add `genba orders publish [<path>...] [--dry-run] [--delete] [--import] [--json]` defaulting to `orders/`.
- Extract pure planner in `orders-publish.ts` validating duplicate slugs, repo/builtin lines, self-parents, cycles, and secrets before forge writes.
- Topologically sort batch orders so parent issues are created before children, rewriting `depends_on` to `#<issueNumber>`.
- Reuse existing open labeled forge issues by slug to skip duplicates and resolve external parent references.
- Delete local `.md` files with `--delete` only after each issue creation succeeds so retries after partial failure stay safe.
- Support `--dry-run` preview with zero forge writes or file deletions, and `--import` to queue newly created issues.
