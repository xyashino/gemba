# @repo/fleet

Pure hexagonal multi-VPS coordinator merging Worker Node snapshots with local Forge state into one canonical board.

## Structure

- `src/domain/canonical-key.ts`: remote URL normalization and repo-scoped canonical entity keys.
- `src/domain/routing.ts`: plane routing for forge actions and worker target resolution.
- `src/domain/fleet-state.ts`: pure state types, canonical deduplication, delivered eviction, and board filtering.
- `src/ports/forge-control.port.ts`: narrow local forge control port (no PR preview or merge).
- `src/ports/worker-transport.port.ts`: worker connection transport port.
- `src/application/fleet-client.ts`: coordinator with SSE refresh coalescing, reconnect backoff, promote rollback, and PR outcome propagation.
- `src/adapters/http-transport.adapter.ts`: direct HTTP `WorkerTransportPort` adapter over `@repo/factory-client`.

## Exports

- `@repo/fleet/*` -> `./src/*.ts`

## Boundaries

- Zero Node/Bun I/O.
- Depends only on `@repo/contracts`, `@repo/factory-client`, and `zod`.
- Never imports `@repo/forge`, `@repo/factory`, `@repo/cell`, or `@repo/gemba-core`.

## Commands

- `bun run check-types`
- `bun run lint`
- `bun run test`
