---
title: Add genba orders inbox and genba orders create CLI commands
line: standard
type: feat
priority: high
plan: genba-dashboard-controls
---

## Objective

Add `genba orders inbox [--json]` to inspect `orders/*.md` files against the daemon queue, and `genba orders create` to create and optionally enqueue a new work order from flags or stdin.

## Context

- `apps/genba/src/cli/commands/orders.ts` implements `runImport`, `runQueue`, `runOrder`, `runCancel`, and `runRun`.
- `apps/genba/src/cli/services/orders-reader.ts` reads `orders/*.md` via `ordersFolderOf` and `parseOrderMarkdown` from `@repo/line/order`.
- `packages/line/src/order.ts` defines `parseOrderMarkdown`, `orderSlugOf`, and frontmatter validation (`title`, `line`, `type`, `priority`, `depends_on`, `parent`, `plan`, `status`).
- `.genba/lines/*.yml` holds the repo's available lines.

## Verify first

- Check how `.genba/lines/*.yml` files are enumerated in `packages/line` so `orders inbox --json` reuses existing line discovery instead of duplicating directory scanning.
- Check whether `orders/` directory absence should return an empty `files: []` list for `orders inbox --json` instead of throwing.

## Open decisions

- `genba orders inbox --json` when daemon is stopped | Default: still list and parse `orders/*.md` with `daemonRunning: false` and `state: 'ready' | 'not_queued' | 'invalid'` (never marks `'known'` when daemon is offline).
- Slug generation when `--slug` is omitted in `genba orders create` | Default: kebab-case slug derived from `--title`, validated with `slugSchema`, rejecting collisions with existing `orders/<slug>.md`.
- File overwrite in `genba orders create` | Default: refuse if `orders/<slug>.md` already exists.

## Out of scope

- Editing or deleting existing `orders/*.md` files.
- Dashboard UI changes (`packages/herdr-genba-mod`).

## Done when

- [ ] `genba orders inbox --json` returns `{ daemonRunning, lines, files }` where each entry has `{ path, slug, title, line, priority, parentSlug, status, body, state: 'ready' | 'known' | 'not_queued' | 'invalid', error }` without aborting when one file has invalid frontmatter.
- [ ] `genba orders create --title <title> [--slug <slug>] [--line <line>] [--priority <p>] [--parent <slug>] [--type <t>] [--body <text> | --body-stdin] [--import] [--json]` validates inputs, writes `orders/<slug>.md` with valid YAML frontmatter, and imports it into the daemon when `--import` is passed.
- [ ] `genba orders create` rejects invalid slugs, unknown lines, invalid priorities, or existing file collisions with a clear error.
- [ ] `USAGE` in `apps/genba/src/cli/commands-registry.ts` documents `orders inbox` and `orders create`.
- [ ] Tests cover both commands (valid/invalid/known files, offline daemon, create + import, collision/validation errors) through the public CLI interface.
- [ ] `bun run test` passes
- [ ] `bun run lint` passes
- [ ] `bun run check-types` passes
- [ ] `bun run format:check` passes
