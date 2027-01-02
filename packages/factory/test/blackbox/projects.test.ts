import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  createProjectContract,
  getProjectContract,
  listProjectsContract,
  updateProjectContract,
} from '@repo/contracts/projects.contract';
import { factoryEventSchema } from '@repo/contracts/events.contract';
import { describe, expect, it } from 'vitest';
import { tempDir } from '../support/temp-dir.ts';
import { CELL_TOKEN, createTestApp } from '../support/test-app.ts';

const replyOf = async (response: Promise<Response>) => {
  const settled = await response;
  return { status: settled.status, body: (await settled.json()) as unknown };
};

const orderBody = (slug: string) => ({
  slug,
  title: `Order ${slug}`,
  body: 'body',
  line: 'standard',
});

const parseSseEvents = (raw: string) => {
  const events: Array<{ seq: number; data: unknown }> = [];
  for (const block of raw.split('\n\n')) {
    let seq = -1;
    const dataLines: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('id:')) seq = Number(line.slice(3).trim());
      if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length > 0) {
      events.push({ seq, data: JSON.parse(dataLines.join('\n')) });
    }
  }
  return events;
};

describe('projects API and project-scoped store', () => {
  it('supports project CRUD and returns 409 on duplicate name or rootPath', async () => {
    const app = createTestApp();
    const rootA = tempDir('proj-a');
    const rootB = tempDir('proj-b');

    const created = await replyOf(
      app.call('POST', '/projects', {
        body: { name: 'alpha', adapter: 'git-forge', rootPath: rootA },
      }),
    );
    expect(created.status).toBe(201);
    const { project } = createProjectContract.out[201].parse(created.body);
    expect(project.name).toBe('alpha');
    expect(project.rootPath).toBe(rootA);
    expect(project.adapter).toBe('git-forge');

    const dupName = await replyOf(
      app.call('POST', '/projects', {
        body: { name: 'alpha', adapter: 'dir', rootPath: rootB },
      }),
    );
    expect(dupName.status).toBe(409);

    const dupRoot = await replyOf(
      app.call('POST', '/projects', {
        body: { name: 'beta', adapter: 'dir', rootPath: rootA },
      }),
    );
    expect(dupRoot.status).toBe(409);

    const list = await replyOf(app.call('GET', '/projects'));
    expect(list.status).toBe(200);
    const parsedList = listProjectsContract.out[200].parse(list.body);
    expect(parsedList.items.some((item) => item.id === project.id)).toBe(true);
    expect(
      parsedList.items.some(
        (item) => item.id === 'default' && item.rootPath === '__default__',
      ),
    ).toBe(false);

    const health = (await replyOf(app.call('GET', '/health'))).body as {
      projectsCount: number;
    };
    expect(health.projectsCount).toBe(parsedList.items.length);

    const snapshot = (await replyOf(app.call('GET', '/snapshot'))).body as {
      projects: Array<{ id: string; rootPath: string }>;
      health: { projectsCount: number };
    };
    expect(
      snapshot.projects.some(
        (item) => item.id === 'default' && item.rootPath === '__default__',
      ),
    ).toBe(false);
    expect(snapshot.health.projectsCount).toBe(snapshot.projects.length);

    const fetched = await replyOf(app.call('GET', `/projects/${project.id}`));
    expect(fetched.status).toBe(200);
    expect(getProjectContract.out[200].parse(fetched.body).project).toEqual(
      project,
    );

    const missing = await replyOf(app.call('GET', '/projects/does-not-exist'));
    expect(missing.status).toBe(404);

    const updated = await replyOf(
      app.call('PATCH', `/projects/${project.id}`, {
        body: { configJson: { remoteUrl: 'https://github.com/org/alpha.git' } },
      }),
    );
    expect(updated.status).toBe(200);
    expect(
      updateProjectContract.out[200].parse(updated.body).project.configJson,
    ).toEqual({ remoteUrl: 'https://github.com/org/alpha.git' });

    const missingPatch = await replyOf(
      app.call('PATCH', '/projects/does-not-exist', {
        body: { configJson: { remoteUrl: 'https://github.com/org/none.git' } },
      }),
    );
    expect(missingPatch.status).toBe(404);

    const deleted = await replyOf(
      app.call('DELETE', `/projects/${project.id}`),
    );
    expect(deleted.status).toBe(200);
    expect(existsSync(rootA)).toBe(true);

    const afterDelete = await replyOf(
      app.call('GET', `/projects/${project.id}`),
    );
    expect(afterDelete.status).toBe(404);
    app.close();
  });

  it('guards deleting a project with active jobs unless force=true is passed', async () => {
    const app = createTestApp();
    const root = tempDir('proj-active');
    const created = createProjectContract.out[201].parse(
      (
        await replyOf(
          app.call('POST', '/projects', {
            body: { name: 'active-proj', adapter: 'dir', rootPath: root },
          }),
        )
      ).body,
    ).project;

    await app.call('POST', '/orders/import', {
      body: { projectId: created.id, orders: [orderBody('run-me')] },
    });
    const claim = await replyOf(
      app.call('POST', '/cells/claims', {
        token: CELL_TOKEN,
        body: { cellId: 'cell_1' },
      }),
    );
    expect(claim.status).toBe(200);

    const blockedDelete = await replyOf(
      app.call('DELETE', `/projects/${created.id}`),
    );
    expect(blockedDelete.status).toBe(409);

    const forcedDelete = await replyOf(
      app.call('DELETE', `/projects/${created.id}?force=true`),
    );
    expect(forcedDelete.status).toBe(200);
    expect(existsSync(root)).toBe(true);
    app.close();
  });

  it('isolates identical slugs across two projects and filters queries by projectId', async () => {
    const dbPath = join(tempDir('multi-proj-db'), 'factory.db');
    const app = createTestApp(undefined, dbPath);
    const rootA = tempDir('iso-a');
    const rootB = tempDir('iso-b');

    const projA = createProjectContract.out[201].parse(
      (
        await replyOf(
          app.call('POST', '/projects', {
            body: { name: 'repo-a', adapter: 'git-forge', rootPath: rootA },
          }),
        )
      ).body,
    ).project;
    const projB = createProjectContract.out[201].parse(
      (
        await replyOf(
          app.call('POST', '/projects', {
            body: { name: 'repo-b', adapter: 'dir', rootPath: rootB },
          }),
        )
      ).body,
    ).project;

    const unknownImport = await replyOf(
      app.call('POST', '/orders/import', {
        body: { projectId: 'unknown-proj', orders: [orderBody('shared-slug')] },
      }),
    );
    expect(unknownImport.status).toBe(404);

    const importA = await replyOf(
      app.call('POST', '/orders/import', {
        body: { projectId: projA.id, orders: [orderBody('shared-slug')] },
      }),
    );
    const importB = await replyOf(
      app.call('POST', '/orders/import', {
        body: { projectId: projB.id, orders: [orderBody('shared-slug')] },
      }),
    );
    expect(importA.status).toBe(200);
    expect(importB.status).toBe(200);

    const allOrders = (await replyOf(app.call('GET', '/orders'))).body as {
      items: Array<{ projectId: string; slug: string }>;
    };
    expect(allOrders.items).toHaveLength(2);

    const ordersA = (
      await replyOf(app.call('GET', `/orders?projectId=${projA.id}`))
    ).body as { items: Array<{ projectId: string; slug: string }> };
    expect(ordersA.items).toHaveLength(1);
    expect(ordersA.items[0]?.projectId).toBe(projA.id);

    const ordersB = (
      await replyOf(app.call('GET', `/orders?projectId=${projB.id}`))
    ).body as { items: Array<{ id: string; projectId: string; slug: string }> };
    expect(ordersB.items).toHaveLength(1);
    expect(ordersB.items[0]?.projectId).toBe(projB.id);

    const claim = await replyOf(
      app.call('POST', '/cells/claims', {
        token: CELL_TOKEN,
        body: { cellId: 'cell_1' },
      }),
    );
    const claimed = (
      claim.body as { assignment: { job: { id: string; projectId: string } } }
    ).assignment.job;
    expect(claimed.projectId).toBe(projA.id);

    await app.call('POST', `/jobs/${claimed.id}/complete`, {
      token: CELL_TOKEN,
      body: {
        cellId: 'cell_1',
        durationMs: 50,
        outcome: { kind: 'blocked', reason: 'needs review' },
      },
    });

    const incA = (
      await replyOf(app.call('GET', `/incidents?projectId=${projA.id}`))
    ).body as { items: Array<{ projectId: string }> };
    const incB = (
      await replyOf(app.call('GET', `/incidents?projectId=${projB.id}`))
    ).body as { items: Array<{ projectId: string }> };
    const incAll = (await replyOf(app.call('GET', '/incidents'))).body as {
      items: Array<{ projectId: string }>;
    };
    expect(incA.items).toHaveLength(1);
    expect(incB.items).toHaveLength(0);
    expect(incAll.items).toHaveLength(1);

    const statsA = (
      await replyOf(app.call('GET', `/stats?projectId=${projA.id}`))
    ).body as {
      filters: { projectId: string | null };
      totals: { orders: number; jobs: number };
    };
    const statsAll = (await replyOf(app.call('GET', '/stats'))).body as {
      filters: { projectId: string | null };
      totals: { orders: number; jobs: number };
    };
    expect(statsA.filters.projectId).toBe(projA.id);
    expect(statsA.totals.orders).toBe(1);
    expect(statsA.totals.jobs).toBe(1);
    expect(statsAll.filters.projectId).toBeNull();
    expect(statsAll.totals.orders).toBe(2);

    const snapB = (
      await replyOf(app.call('GET', `/snapshot?projectId=${projB.id}`))
    ).body as { orders: Array<{ projectId: string }>; incidents: unknown[] };
    expect(snapB.orders).toHaveLength(1);
    expect(snapB.orders[0]?.projectId).toBe(projB.id);
    expect(snapB.incidents).toHaveLength(0);

    const orderBId = ordersB.items[0]!.id;
    const cellEvent = await replyOf(
      app.call('POST', '/cells/events', {
        token: CELL_TOKEN,
        body: {
          orderId: orderBId,
          stationId: 'build',
          kind: 'status',
          state: 'working',
          detail: 'implementing',
        },
      }),
    );
    expect(cellEvent.status).toBe(200);

    const controller = new AbortController();
    const sseResponse = await app.call(
      'GET',
      `/events?since=0&projectId=${projB.id}`,
      { signal: controller.signal },
    );
    const reader = sseResponse.body!.getReader();
    const decoder = new TextDecoder();
    let decoded = '';
    while (decoded.split('\n\n').filter(Boolean).length < 2) {
      const { value, done } = await reader.read();
      if (done) break;
      decoded += decoder.decode(value, { stream: true });
    }
    controller.abort();
    await reader.cancel().catch(() => undefined);

    const frames = parseSseEvents(decoded);
    expect(frames.length).toBeGreaterThanOrEqual(2);
    const events = frames.map((frame) => factoryEventSchema.parse(frame.data));
    for (const event of events) {
      expect(event.projectId).toBe(projB.id);
    }
    expect(
      events.some(
        (event) =>
          event.type === 'agent' &&
          event.order === orderBId &&
          event.projectId === projB.id,
      ),
    ).toBe(true);

    app.close();
  });
});
