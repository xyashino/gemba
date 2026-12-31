# @repo/prompt

Typed frontmatter parser and Handlebars prompt renderer.

## How it works

- `src/prompt.ts`: parses YAML frontmatter, validates against Zod schemas, and compiles Handlebars templates for runtime and sync stages.

## Exports

- `@repo/prompt/*` -> `./dist/*.js` (types: `./dist/*.d.ts`)

## Boundaries

- Depends only on `handlebars`, `yaml`, and `zod`.
- Never imported by `@repo/factory`.

## Commands

- `bun run build`
- `bun run check-types`
- `bun run lint`
- `bun run test`
