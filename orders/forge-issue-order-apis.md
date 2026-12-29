---
title: Add issue read, create, comment, and label APIs to @repo/forge
line: standard
type: feat
priority: high
plan: forge-issue-orders
---

## Objective

Extend `@repo/forge` with GitHub (`gh`) and GitLab (`glab`) issue operations needed to store and manage Genba work orders as forge issues: listing issues by label, fetching a single issue, creating an issue, posting comments, and adding/removing labels.

## Context

- `packages/forge/src/types.ts` defines `RemoteForgeClient`, `IssueLabel`, `ForgeRef`, `ForgeResult`, and `ForgeError`.
- `packages/forge/src/gh.ts` implements GitHub CLI calls (and uses `gh api` for edits because older `gh` releases fail on classic Projects).
- `packages/forge/src/glab.ts` implements GitLab CLI calls (`glab`, handling both `issues` and `work_items` URLs).
- `packages/cell/src/ports/forge.port.ts` and `packages/cell/src/adapters/forge/forge.ts` wrap `@repo/forge` for Cell and CLI callers.
- `packages/factory` and `packages/line` never depend on `@repo/forge`.

## Behaviour

1. Add issue types to `packages/forge/src/types.ts`:
   - `IssueState`: `'open' | 'closed'`.
   - `ForgeIssue`: `{ number: number; url: string; title: string; body: string; state: IssueState; labels: string[]; updatedAt: string }`.
   - `ListIssuesOptions`: `{ label?: string; state?: IssueState | 'all'; limit?: number }`.
   - `CreateIssueSpec`: `{ cwd: string; title: string; body: string; labels?: IssueLabel[] }`.
   - `SetIssueLabelsSpec`: `{ cwd: string; issueNumber: number; add?: IssueLabel[]; remove?: string[] }`.
2. Add methods to `RemoteForgeClient` in `packages/forge/src/types.ts` and forward them through `packages/forge/src/client.ts` and `packages/cell/src/ports/forge.port.ts` + `packages/cell/src/adapters/forge/forge.ts`:
   - `listIssues(cwd: string, options?: ListIssuesOptions): Promise<ForgeIssue[]>`
   - `getIssue(cwd: string, issueNumber: number): Promise<ForgeIssue>`
   - `createIssue(spec: CreateIssueSpec): Promise<ForgeResult>`
   - `commentIssue(cwd: string, issueNumber: number, body: string): Promise<void>`
   - `setIssueLabels(spec: SetIssueLabelsSpec): Promise<string[]>` (returns warnings; label create/add/remove failures return warnings instead of throwing, matching `PublishPrSpec` label semantics).
3. GitHub adapter (`packages/forge/src/gh.ts`):
   - `listIssues`: `gh issue list --state <state> [--label <label>] --limit <n> --json number,url,title,body,state,labels,updatedAt` (map `OPEN`/`CLOSED` to `'open'`/`'closed'`; null body to `''`).
   - `getIssue`: `gh issue view <n> --json number,url,title,body,state,labels,updatedAt`.
   - `createIssue`: ensure labels exist via `gh label create --force` (non-fatal warnings), create via `gh issue create`, return `{ number, url, warnings }`.
   - `commentIssue`: `gh issue comment <n> --body-file -` (or existing `bodyArgs` helper).
   - `setIssueLabels`: use `gh label create` + `gh api` POST/DELETE on `issues/<n>/labels` (ignoring 404 on DELETE), returning warnings on failure.
4. GitLab adapter (`packages/forge/src/glab.ts`):
   - `listIssues`: `glab issue list` (JSON output with state/label filter and pagination up to `limit`, mapping `opened` -> `'open'`, `closed` -> `'closed'`, `iid` -> `number`, `web_url` -> `url`, `description` -> `body`).
   - `getIssue`: `glab issue view <n> --output json`.
   - `createIssue`: ensure labels exist (non-fatal warnings), create via `glab issue create`, parse issue/work_item URL.
   - `commentIssue`: `glab issue note <n> --message ...`.
   - `setIssueLabels`: `glab label create` + `glab issue update <n> --label/--unlabel`, returning warnings on failure.
5. Respect existing `beforePublish` secret-guard hook and `redact` error scrubbing on `createIssue` and `commentIssue`.

## Verify first

- Check `packages/forge/src/client.ts` and `packages/cell/src/adapters/forge/forge.ts` to confirm how `RemoteForgeClient` methods are wired and tested.
- Check existing `gh` and `glab` label helpers in `packages/forge/src/gh.ts` and `packages/forge/src/glab.ts` so label creation/application is reused without duplication.

## Out of scope

- Order parsing, Factory schema changes, CLI `orders` commands, Cell delivery/escalation changes, and dashboard UI (handled in follow-up orders in `forge-issue-orders`).

## Done when

- `packages/forge` unit tests cover `listIssues`, `getIssue`, `createIssue`, `commentIssue`, and `setIssueLabels` for both `gh` and `glab`, including label warning fallback and secret redaction.
- `packages/cell` forge adapter tests pass with the new `ForgePort` methods.
- `bun run test`, `bun run lint`, `bun run check-types`, and `bun run format:check` pass for `packages/forge` and `packages/cell`.
- One ADR entry added under `.genba/memory/decisions/`.
