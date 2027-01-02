import { describe, expect, it, vi } from 'vitest';
import type { ExecResult } from 'herdr';
import type { GembaClient } from '../integration/gemba-client.ts';
import { createDashboardRepository } from '../integration/repository.ts';

const ok = (stdout: unknown = '{}'): ExecResult => ({
  code: 0,
  stdout: typeof stdout === 'string' ? stdout : JSON.stringify(stdout),
  stderr: '',
});

const createClient = (): GembaClient => ({
  connected: true,
  url: 'http://127.0.0.1:41000',
  connectedFor: () => true,
  connect: vi.fn(async () => ({
    status: 'connected' as const,
    url: 'http://127.0.0.1:41000',
    eventSeq: 1,
  })),
  disconnect: vi.fn(async () => {}),
  send: vi.fn(async () => ({
    ok: true as const,
    status: 200,
    body: JSON.stringify({
      seq: 3,
      queue: { desired: 1, cells: [], orders: [] },
    }),
  })),
  subscribeEvents: vi.fn(async () => {}),
});

describe('dashboard repository', () => {
  it('fetches snapshots strictly over HTTP with zero CLI spawns', async () => {
    const execTarget = vi.fn(async () => ok());
    const execLocal = vi.fn(async () => ok());
    const client = createClient();
    const repo = createDashboardRepository(
      execTarget,
      async () => ok(),
      client,
      execLocal,
    );

    const localSnap = await repo.getSnapshot({
      machineId: 'local',
      statsRange: 'all',
      activityLimit: 50,
    });
    const remoteSnap = await repo.getSnapshot({
      machineId: 'genba_1',
      statsRange: '24h',
      activityLimit: 50,
    });

    expect(localSnap.code).toBe(0);
    expect(remoteSnap.code).toBe(0);
    expect(client.send).toHaveBeenCalledTimes(2);
    expect(execTarget).not.toHaveBeenCalled();
    expect(execLocal).not.toHaveBeenCalled();
  });

  it('runs repo-scoped CLI calls on execLocal even when target executor points elsewhere', async () => {
    const execTarget = vi.fn(async () => ok());
    const execLocal = vi.fn(async () => ok());
    const repo = createDashboardRepository(
      execTarget,
      async () => ok(),
      createClient(),
      execLocal,
    );

    await repo.getInbox();
    await repo.getOpenPrs();
    await repo.getChecks();
    await repo.syncPrs();
    await repo.getPrView('order-1');
    await repo.mergePr('order-1', 'squash');
    await repo.rebasePr('order-1');

    expect(execTarget).not.toHaveBeenCalled();
    expect(execLocal).toHaveBeenCalledTimes(7);
  });
});
