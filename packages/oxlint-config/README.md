# @repo/oxlint-config

Shared Oxlint configurations and custom `repo/*` lint rules for the monorepo.

## How it works

- `base.ts`: shared lint config extending built-in Oxlint rules and enabling custom `repo/*` rules.
- `react.ts`: React-specific lint configuration.
- `plugins/repo.ts`: custom JS plugin implementing:
  - `repo/no-barrel-exports` (`error`)
  - `repo/no-comments` (`off` in `base.ts`)
  - `repo/no-double-cast` (`error`)
  - `repo/no-undeclared-env-vars` (`error`)
  - `repo/require-readme` (`error`)

## Exports

- `@repo/oxlint-config/base` -> `./base.ts`
- `@repo/oxlint-config/react` -> `./react.ts`

## Boundaries

- Tooling package only; never imported by runtime code.

## Commands

- `bun run check-types`
- `bun run lint`
- `bun run test`
