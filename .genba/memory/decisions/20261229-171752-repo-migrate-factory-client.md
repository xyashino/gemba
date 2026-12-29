---
scope: repo
summary: Migrate cell, CLI, and Herdr mod to @repo/factory-client
why: Remove duplicate HTTP/SSE client code, fix SSE id seq parsing in genba-client, and fetch snapshot in one request
date: 2026-12-29
sources:
  - packages/cell/src/runtime/loop.ts
  - apps/genba/src/cli/commands/snapshot.ts
  - packages/herdr-genba-mod/src/modules/genba-dashboard/integration/genba-client.ts
tags: [factory-client, sse, snapshot, refactor]
---

- Replace `loopback-api.ts` and `loopback-api.port.ts` in `packages/cell` with `createCellFactoryClient` and `@repo/factory-client/errors`
- Migrate all `apps/genba` CLI and standalone callers to `createCliFactoryClient` / `createCellFactoryClient`
- Update `genba snapshot` to fetch Factory state via one `GET /api/v1/snapshot` call while keeping local `activity` and forge `inbox`
- Switch `genba-client.ts` SSE streaming to `createCliFactoryClient.events.stream`, removing hand-rolled `parseSsePayload` so `seq` comes from SSE `id:` headers
- Preserve on-demand `genba tunnel connect|disconnect`, in-memory token isolation, and `/api/v1/snapshot` polling fallback when streaming body is absent
