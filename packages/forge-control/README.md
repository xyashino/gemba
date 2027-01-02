# @repo/forge-control

Local Control Plane adapter implementing `ForgeControlPort` from `@repo/fleet` for TTL-cached GitHub/GitLab reads and local human Forge actions.

## Structure

- `src/types.ts`: repo bindings, adapter dependencies, narrow forge/rebase ports, and `UnknownRepoError`.
- `src/repo-registry.ts`: canonical `repoKey` registry for local repository bindings.
- `src/ttl-cache.ts`: per-repo TTL cache with concurrent single-flight deduplication and non-caching failures.
- `src/forge-control.adapter.ts`: `createForgeControl` implementing `listInbox`, `listOpenPrs`, `getChecks`, `claimAndLabel`, `unlockClaim`, and `rebasePr`.

## Exports

- `@repo/forge-control/*` -> `./src/*.ts`

## Boundaries

- Local Control Plane only. No PR preview (`getPrView`) and no in-app merge (`mergePr`).
- Never imports `@repo/factory`, `@repo/cell`, or `@repo/gemba-core`.
- Rebase execution is injected via `RebaseRunnerPort`.

## Commands

- `bun run check-types`
- `bun run lint`
- `bun run test`
