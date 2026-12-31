# Genba

Injectable autonomous software factory for any git repo. Wraps existing AI CLIs (`claude`, `codex`, `copilot`, `cursor`, `opencode`, `antigravity`) into repeatable production lines delivering verified Pull/Merge Requests — zero server required on day 1.

## Quick start

Needs `git` with an `origin` remote, a logged-in `gh` or `glab`, and at least one supported AI CLI (`claude`, `antigravity`, `codex`, `copilot`, `cursor`, or `opencode`).

Install the latest release binary (Linux x64/arm64, macOS arm64/x64):

```sh
curl -fsSL https://raw.githubusercontent.com/xyashino/genba/main/scripts/install-release.sh | sh
```

Windows x64 (PowerShell):

```powershell
irm https://raw.githubusercontent.com/xyashino/genba/main/scripts/install-release.ps1 | iex
```

> In Windows PowerShell, `gc` is a built-in alias for `Get-Content`. Invoke `gc.exe` directly or run `Remove-Item alias:gc` in your profile.

Or build from a source checkout:

```sh
bun install && bun run build   # compiles apps/genba-core/dist/gc
node scripts/install.mjs       # copies it to ~/.local/bin

cd your-repo
gc init                        # writes .genba/ config, lines and roles
gc doctor
gc doctor --test-pr            # opens and updates a real PR and issue; close both after
gc order run #42               # one issue order, to a pull request
gc order run #42 --no-deliver  # eval run without opening a pull request
```

Work orders: GitHub/GitLab Issues labeled `genba:order` (configurable via `orders.label`), with optional YAML frontmatter (`slug`, `line`, `type`, `priority`, `depends_on: "#<n>"`, `plan`).

Queue mode: `gc order create --title "..." --line standard` (creates a labeled issue; add `--import` to queue immediately), `gc order inbox` (lists open labeled issues and their sync state), `gc order import` (syncs open labeled issues, or `gc order import #42 #43`), `gc start 3`, `gc watch` (`--full` for detailed Cell history), `gc order list`, `gc pr sync` (records merged or closed PRs), `gc pr checks` (CI of delivered PRs), `gc pr rebase` (rebases conflicting PRs), `gc incident list`, `gc clean`, `gc stop`.

Config `.genba/config.json` `orders` options: `label` (default `"genba:order"`), `syncStatusLabels` (default `true`), `pollIntervalSeconds` (default `0`; set `> 0` for opt-in background issue polling in the daemon).

When `memory.autoUpdate` is enabled in `.genba/config.json`, `kaizen` updates `.genba/memory/` inside each delivered MR. `gc --help` lists all commands.

In this repo, `gc doctor` warns when the binary lags behind the checked out sources.

`gc update [--repo <path>] [--force] [--no-restart]`: pull, install, build, replace running binary. Checkout: `--repo`, else `GENBA_REPO`, else build checkout. Clean checkout on `main` required; `--force` allows other branches and rebuild when up to date. Idle daemon restarts with same cell count; busy one keeps running with warning unless `--force`.

> Agents run with your user rights and without permission prompts. Use genba only on repos and orders you trust.

## Docs

- [docs/README.md](docs/README.md) — Overview, core value, glossary
- [.genba/memory/knowledge/index.md](.genba/memory/knowledge/index.md) — Engineering reference map
- [.genba/memory/knowledge/architecture.md](.genba/memory/knowledge/architecture.md) — Monorepo layout, runtime boundaries, import rules
- [.genba/memory/knowledge/boundaries.md](.genba/memory/knowledge/boundaries.md) — Runtime ownership matrix, topology, invariants
- [.genba/memory/knowledge/lines-and-roles.md](.genba/memory/knowledge/lines-and-roles.md) — Repo-agnostic Lines, `ROLE.md` guards, Cell runtime
- [.genba/memory/knowledge/forge-delivery-and-safety.md](.genba/memory/knowledge/forge-delivery-and-safety.md) — PR/MR templates, Forge Andon, secret scanning
- [.genba/memory/knowledge/memory-and-kaizen.md](.genba/memory/knowledge/memory-and-kaizen.md) — Memory layers, `manifest.memory` flags, in-MR `kaizen`
- [.genba/memory/knowledge/migration.md](.genba/memory/knowledge/migration.md) — Phased migration plan from `software-factory`

## Workspace

- `apps/genba-core`: single compiled `gc` CLI binary (CLI, `operator` client, standalone runner, local Factory/Cell runtimes)
- `packages/factory`: local control plane (Hono, scheduler, supervisor, SQLite)
- `packages/cell`: worker runtime, station execution, built-in roles, live guards
- `packages/forge`: git, GitHub (`gh`), and GitLab (`glab`) PR/MR and issue primitives
- `packages/runners`: AI CLI runner adapters (`claude`, `antigravity`, `codex`, `copilot`, `cursor`, `opencode`) and `herdr` execution
- `packages/contracts`: shared Zod HTTP/operator wire contracts and enums
- `packages/line`: manifest, line YAML, orders, memory, secrets, and runtime paths
- `packages/os-kit`: process, filesystem, and workspace I/O shared by app, cell, and factory
- `packages/contract-kit`: shared Zod contract field/reply helpers
- `packages/sqlite-kit`: Bun SQLite + Drizzle DB & migration helpers
- `packages/prompt`: typed frontmatter + Handlebars template renderer (`stage: sync` and `stage: runtime`)
- `packages/nitpick`: AI rules/skills/docs generator & checker
- `packages/eslint-config`: shared ESLint configs
- `packages/typescript-config`: shared TypeScript configs

## Commands

- `bun install`: install dependencies, set up husky, build & sync nitpick
- `bun run ci:verify`: format check, lint, type-check, test, and build via Turborepo
- `bun run nitpick:sync`: regenerate AI docs from `.nitpick/`
- `bun run nitpick:check`: verify generated docs and commit/decision rules
