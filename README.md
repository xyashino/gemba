<div align="center">

<picture>
  <img alt="Gemba — Autonomous Software Factory for Any Git Repo" src="docs/assets/banner.jpg" width="100%" />
</picture>

<br />

**Injectable autonomous software factory for any git repository.**  
Wrap your existing AI CLIs into repeatable production lines that turn Issues into verified Pull/Merge Requests — single binary, zero server required on day 1.

<p>
  <a href="https://github.com/xyashino/gemba/releases"><img src="https://img.shields.io/github/v/release/xyashino/gemba?style=flat-square&color=C94130&labelColor=1C1714&label=release" alt="Latest Release" /></a>
  <img src="https://img.shields.io/badge/binary-gc%20(Linux%20%7C%20macOS%20%7C%20Windows)-C9A45C?style=flat-square&labelColor=1C1714" alt="Single Binary" />
  <img src="https://img.shields.io/badge/forges-GitHub%20%7C%20GitLab-D9654B?style=flat-square&labelColor=1C1714" alt="GitHub & GitLab" />
  <img src="https://img.shields.io/badge/AI%20CLIs-6%20supported-8C9A6E?style=flat-square&labelColor=1C1714" alt="6 AI CLIs" />
</p>

<p>
  <a href="#quick-start">Quick Start</a> &nbsp;·&nbsp;
  <a href="#why-gemba">Why Gemba</a> &nbsp;·&nbsp;
  <a href="#how-it-works">How It Works</a> &nbsp;·&nbsp;
  <a href="#workflows--commands">Commands</a> &nbsp;·&nbsp;
  <a href="#documentation">Docs</a>
</p>

</div>

---

## Why Gemba

Ad-hoc AI coding sessions are hard to repeat, noisy to supervise, and easy to lose context in. **Gemba** (*現場* — Japanese for *"the real place"*, the factory floor) brings Toyota Production System discipline to AI-assisted engineering:

- **60-second injection** — `gc init` inspects your repo's stack, verify scripts, rules, runners, and git forge, then writes `.genba/` with zero infrastructure to provision.
- **Bring your own AI CLIs** — orchestrate `claude`, `antigravity`, `codex`, `copilot`, `cursor`, or `opencode` per role. Mix fast and deep models across stations on the same line.
- **Forge-native from Issue to PR** — GitHub and GitLab Issues (`genba:order`) are your work orders. Gemba isolates each order in its own git worktree, runs your checks, and opens a verified PR/MR.
- **Surgical context & live guards** — each role (`planner`, `builder`, `doctor`, `mechanic`, `kaizen`) gets only what it needs and must pass live `gc operator done` guards before advancing.
- **Self-healing with Andon escalation** — when a station stalls, `mechanic` triages first. If human input is needed, Gemba pulls the Andon cord: pushes a WIP Draft PR, opens a `genba:andon` Issue, and frees the Cell for the next order.
- **Compounding repo memory** — `.genba/memory/` stores architectural knowledge, notes, and ADRs in git. With `memory.autoUpdate`, `kaizen` keeps repo memory fresh inside every delivered PR/MR.

---

## How It Works

```mermaid
flowchart LR
    Issue["GitHub / GitLab Issue<br/>(genba:order)"] --> Factory["Host Factory<br/>Fair Cell Pool & Scheduler"]
    Factory --> Cell["Cell (Isolated Worktree)<br/>Line: fast | standard | feature"]

    subgraph Line["Production Line Stations"]
        direction LR
        Planner["Planner"] --> Builder["Builder"] --> Doctor["Doctor"] --> Kaizen["Kaizen"]
    end

    Cell --> Line
    Line -->|guards pass| PR["Verified PR / MR"]
    Line -->|blocker| Mechanic["Mechanic Triage"]
    Mechanic -->|self-healed| Line
    Mechanic -->|needs human| Andon["WIP Draft PR +<br/>genba:andon Issue"]
```

| Concept | Role on the factory floor |
| :--- | :--- |
| **Order** | A GitHub/GitLab Issue (`genba:order`) with optional YAML frontmatter (`slug`, `line`, `priority`, `depends_on`, `plan`). Owns 1 branch (`genba/<slug>`), 1 worktree, and 1 PR/MR. |
| **Plan** | An epic/batch of related Orders forming a dependency DAG, claimed atomically via git locks (`gc plan import`). |
| **Line** | A repeatable workflow blueprint in `.genba/lines/` (`fast`, `standard`, `feature`, plus `rebase` and `memory-consolidate`). |
| **Cell** | A disposable worker slot in a host-wide fair pool (`gc start 3` / `gc cell scale 5`) that claims one Job at a time. |
| **Role** | An executable `ROLE.md` contract (`rules`, `skills`, `outputs`, `guards`) compiled at runtime for each station. |
| **Andon** | Escalation protocol when automation cannot safely proceed — hands off context cleanly without blocking other Cells. |

---

## Supported Ecosystem

| Category | Supported |
| :--- | :--- |
| **AI CLI Runners** | `claude` · `antigravity` · `codex` · `copilot` · `cursor` · `opencode` |
| **Git Forges** | GitHub (`gh`) · GitLab (`glab`) |
| **Prebuilt Binaries** | Linux (`x64`, `arm64`) · macOS (`arm64`, `x64`) · Windows (`x64`) |
| **Terminal Backend** | `herdr-core` (`hc`) + optional `gemba-herdr` dashboard mod |

---

## Quick Start

**Prerequisites:** `git` with an `origin` remote, a logged-in `gh` or `glab` CLI, and at least one supported AI CLI.

### 1. Install `gc`

**Linux & macOS:**

```sh
curl -fsSL https://raw.githubusercontent.com/xyashino/gemba/main/scripts/install-release.sh | sh
```

**Windows (PowerShell):**

```powershell
irm https://raw.githubusercontent.com/xyashino/gemba/main/scripts/install-release.ps1 | iex
```

> [!NOTE]
> In Windows PowerShell, `gc` is a built-in alias for `Get-Content`. Invoke `gc.exe` directly or add `Remove-Item alias:gc` to your PowerShell profile.

<details>
<summary>Or build from source</summary>

```sh
bun install && bun run build   # compiles apps/gemba-core/dist/gc
node scripts/install.mjs       # installs to ~/.local/bin/gc
```

</details>

### 2. Inject into any repo & deliver your first PR

```sh
cd your-repo
gc init                        # detects stack & writes .genba/ config, lines, and roles
gc doctor                      # verifies config, runners, forge auth, and server
gc order run #42               # runs issue #42 through a Line -> opens a verified PR/MR
```

Want to dry-run an order or benchmark a Line without opening a PR?

```sh
gc order run #42 --no-deliver
```

Want to verify end-to-end PR/Issue permissions before your first real run?

```sh
gc doctor --test-pr            # opens and updates a test PR & issue (close both after)
```

---

## Workflows & Commands

Gemba scales smoothly from a single-issue run to a multi-repo host factory with parallel Cells.

<details open>
<summary><strong>Queue & Plan Mode (parallel Cells)</strong></summary>

```sh
gc order create --title "Add rate limiter" --line standard --import
gc order inbox                 # list open labeled issues & sync state
gc order import                # sync all open genba:order issues (or: gc order import #42 #43)
gc plan import my-epic         # atomically claim & import all open issues in a plan

gc start 3                     # start host server with 3 Cells
gc watch                       # live event stream (--full for detailed Cell history)
gc order ls                    # inspect recent orders
gc stats                       # aggregate cost, tokens, duration, and retries
gc stop
```

</details>

<details>
<summary><strong>Multi-Repo Host Server & Remote VPS Tunnel</strong></summary>

A single host-wide `gc server` manages a shared fair Cell pool across multiple repositories:

```sh
gc server start --cells 4      # start host factory daemon
gc project add .               # register current repo (optional: --name, --max-cells)
gc project ls                  # list registered projects
gc cell ls                     # inspect active Cells across projects
gc cell scale 6                # dynamically resize the global Cell pool

gc tunnel connect --ssh vps    # reuse an SSH loopback tunnel to a remote host factory
```

</details>

<details>
<summary><strong>PR Lifecycle, Incidents, Memory & Maintenance</strong></summary>

```sh
gc pr view <slug>              # PR details, CI checks, and evidence files
gc pr checks                   # CI status of all delivered PRs
gc pr rebase                   # rebase conflicting or behind delivered PRs
gc pr merge <slug>             # merge PR and sync Factory state
gc pr sync                     # reconcile externally merged/closed PRs

gc incident ls                 # view open Andon incidents
gc incident resolve <id> <res> # resolve an incident and resume/close the order

gc memory consolidate          # distill .genba/memory/notes & decisions into knowledge/
gc clean                       # remove worktrees & branches of merged/closed orders
gc update                      # self-update binary from GitHub Releases or local checkout
```

</details>

### Configuration Highlights (`.genba/config.json`)

- **`orders.label`** *(default `"genba:order"`)* — GitHub/GitLab issue label treated as work orders.
- **`orders.syncStatusLabels`** *(default `true`)* — keeps forge status labels in sync with Factory state.
- **`orders.pollIntervalSeconds`** *(default `0`)* — set `> 0` for background issue polling in the daemon.
- **`memory.autoUpdate`** — enables in-MR `kaizen` updates to `.genba/memory/` before delivery.

Run `gc --help` for the full command reference.

---

## Security & Trust Model

> [!WARNING]
> **Autonomous execution:** Agents run with your local user permissions and without interactive permission prompts. Use Gemba only on repositories, branches, and work orders you trust.

Gemba includes built-in secret scanning before forge delivery and isolates each order in its own git worktree, but it is **not** a security sandbox against untrusted code or prompt injection in public issues.

---

## Documentation

| Guide | Description |
| :--- | :--- |
| [docs/README.md](docs/README.md) | Product overview, core value, and full glossary |
| [.genba/memory/knowledge/index.md](.genba/memory/knowledge/index.md) | Engineering reference map |
| [.genba/memory/knowledge/architecture.md](.genba/memory/knowledge/architecture.md) | Monorepo layout, single-binary packaging, and import boundaries |
| [.genba/memory/knowledge/boundaries.md](.genba/memory/knowledge/boundaries.md) | Runtime ownership matrix, topology, and hard invariants |
| [.genba/memory/knowledge/lines-and-roles.md](.genba/memory/knowledge/lines-and-roles.md) | Repo-agnostic Lines, `ROLE.md` guards, and Cell runtime |
| [.genba/memory/knowledge/order-lifecycle.md](.genba/memory/knowledge/order-lifecycle.md) | Parent gating, retries, incidents, `sync`, and `checks` |
| [.genba/memory/knowledge/forge-delivery-and-safety.md](.genba/memory/knowledge/forge-delivery-and-safety.md) | PR/MR templates, Andon handoff, secret scanning, `gh`/`glab` quirks |
| [.genba/memory/knowledge/memory-and-kaizen.md](.genba/memory/knowledge/memory-and-kaizen.md) | Memory layers, `manifest.memory` flags, and in-MR `kaizen` |

---

## Contributing & Monorepo

<details>
<summary><strong>Workspace layout & developer commands</strong></summary>

Gemba is a Bun + Turborepo monorepo.

### Apps

- `apps/gemba-core` — single compiled `gc` CLI binary (CLI, `operator` client, standalone runner, local Factory/Cell runtimes)
- `apps/gemba-herdr` — `herdr` dashboard mods and installer (`gemba-herdr`)

### Packages

- `packages/factory` — host control plane (Hono, fair scheduler, supervisor, SQLite)
- `packages/factory-client` — typed HTTP/SSE client for the Factory control plane
- `packages/cell` — worker runtime, station execution, built-in roles, live guards
- `packages/forge` — git, GitHub (`gh`), and GitLab (`glab`) PR/MR, lock, and issue primitives
- `packages/runners` — AI CLI adapters (`claude`, `antigravity`, `codex`, `copilot`, `cursor`, `opencode`) and `herdr` execution
- `packages/line` — manifest, line YAML, orders, memory, secrets, and runtime paths
- `packages/contracts` & `packages/contract-kit` — shared Zod HTTP/operator wire contracts and enums
- `packages/prompt` — typed frontmatter + Handlebars template renderer (`stage: sync` and `stage: runtime`)
- `packages/os-kit` & `packages/sqlite-kit` — process/filesystem/workspace I/O and Bun SQLite + Drizzle helpers
- `packages/eda`, `packages/host`, `packages/herdr-genba-mod` — event-driven primitives, host helpers, and herdr integration
- `packages/nitpick` — AI rules/skills/docs generator & checker (`.nitpick/` -> `.agents/`, `AGENTS.md`, `CLAUDE.md`)
- `packages/oxlint-config`, `packages/eslint-config`, `packages/typescript-config` — shared lint & TypeScript configs

### Commands

```sh
bun install            # install deps, set up husky, build & sync nitpick
bun run ci:verify      # format check, lint, type-check, test, and build via Turborepo
bun run nitpick:sync   # regenerate AI docs from .nitpick/
bun run nitpick:check  # verify generated docs and commit/decision rules
```

</details>
