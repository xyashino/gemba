---
title: herdr-core eager workspace logs terminal
summary: WorkspacePort.ensure spawns a detached hc logs terminal on cell open if none is live
paths:
  - packages/os-kit/src/herdr-workspaces.ts
  - packages/os-kit/src/ports/workspace.port.ts
  - packages/os-kit/src/__tests__/herdr-workspaces.test.ts
  - packages/factory/src/application/services/cells/cell-homes.ts
sources:
  - packages/os-kit/src/herdr-workspaces.ts
  - packages/os-kit/src/ports/workspace.port.ts
  - packages/factory/src/application/services/cells/cell-homes.ts
  - .genba/memory/decisions/20261227-220300-repo-add-eager-space-and-cell-drain.md
verifiedAt: 352700d
---

# herdr-core eager workspace logs terminal

Updates [herdr-core workspace terminal cleanup](./hc-workspace-cleanup.md): `WorkspacePort.ensure(label, argv)` is restored in `packages/os-kit/src/ports/workspace.port.ts` and `packages/os-kit/src/herdr-workspaces.ts`.

- `ensure` lists server-side with `hc ls --all --json --label genba=true --label genba_workspace=<workspace> --label herdr.tab=logs` and skips spawning if any match has `state === undefined || state === 'live'`.
- Otherwise spawns `hc run --bg --no-parent --no-notify --cwd <repoRoot> --name <name> --label ... -- <argv>` with `genba=true`, `genba_tab=logs`, `genba_workspace`, `herdr.space`, `herdr.tab=logs`, and `where=<workspace> / logs`.
- Terminal `--name` lowercases, collapses non-`[a-z0-9_-]` to `-`, trims leading/trailing `[-_]`, and caps at 32 chars.
- `createCellHomes.open` calls `workspaces.ensure` with `[...selfCommand, 'watch', '--full', '--clear', '--cell', cellId]` after resetting local logs (skipped if `selfCommand` empty); failures warn and never block cell startup.
