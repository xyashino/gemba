import { describe, expect, it, vi } from 'vitest';
import {
  promoteToMachine,
  unlockFailedPromotion,
} from '../core/actions/promote.ts';
import { createDashboardStore } from '../core/store.ts';
import {
  createEmptyMachineSession,
  type InboxIssue,
} from '../domain/models.ts';
import type { GembaClient } from '../integration/gemba-client.ts';
import type { DashboardRepository } from '../integration/repository.ts';

const createRepoStub = (
  overrides: Partial<DashboardRepository> = {},
): DashboardRepository => ({
  runGemba: vi.fn(async () => ({ code: 0, stdout: '{}', stderr: '' })),
  getChecks: vi.fn(async () => null),
  getInbox: vi.fn(async () => null),
  getOpenPrs: vi.fn(async () => null),
  syncPrs: vi.fn(async () => null),
  getSnapshot: vi.fn(async () => ({ code: 0, stdout: '{}', stderr: '' })),
  getOrderDetail: vi.fn(async () => ({ code: 0, stdout: '{}', stderr: '' })),
  getPrView: vi.fn(async () => ({ code: 0, stdout: '{}', stderr: '' })),
  mergePr: vi.fn(async () => ({ code: 0, stdout: '{}', stderr: '' })),
  rebasePr: vi.fn(async () => ({ code: 0, stdout: '{}', stderr: '' })),
  pullRepo: vi.fn(async () => ({ code: 0, stdout: '', stderr: '' })),
  openUrl: vi.fn(async () => ({ code: 0, stdout: '', stderr: '' })),
  getLocalRemoteUrl: vi.fn(async () => 'git@github.com:xyashino/gemba.git'),
  acquireRemoteLock: vi.fn(async () => 'acquired' as const),
  releaseRemoteLock: vi.fn(async () => {}),
  setIssueLabels: vi.fn(async () => []),
  ...overrides,
});

const createClientStub = (
  sendImpl: GembaClient['send'] = async () => ({
    ok: true,
    status: 200,
    body: JSON.stringify({ imported: 1 }),
  }),
): GembaClient => ({
  connected: true,
  url: 'http://127.0.0.1:1',
  connect: vi.fn(async () => ({ status: 'no_daemon' as const })),
  disconnect: vi.fn(async () => {}),
  send: vi.fn(sendImpl),
  subscribeEvents: vi.fn(async () => {}),
});

const seedMachines = (store: ReturnType<typeof createDashboardStore>) => {
  store.state.machines.local = {
    ...createEmptyMachineSession({ machine: null, cwd: '/local/gemba' }),
    host: 'laptop-local',
    connection: { state: 'live', seq: 1, activity: 'streaming' },
    projects: [
      {
        id: 'local-proj',
        name: 'gemba',
        adapter: 'git-forge',
        rootPath: '/local/gemba',
        maxCells: 1,
        remoteUrl: 'https://github.com/xyashino/gemba.git',
      },
    ],
  };
  store.state.machines['vps-1'] = {
    ...createEmptyMachineSession({ machine: 'vps-1', cwd: null }),
    host: 'vps-eu-host',
    version: '1.2.3',
    connection: { state: 'live', seq: 5, activity: 'streaming' },
    projects: [
      {
        id: 'vps-proj-42',
        name: 'gemba',
        adapter: 'git-forge',
        rootPath: '/srv/gemba',
        maxCells: 2,
        remoteUrl: 'https://github.com/xyashino/gemba/',
      },
    ],
  };
};

describe('cross-machine promotion', () => {
  it('matches target projectId by remote URL, labels with target health.host, and posts to target Factory HTTP API', async () => {
    const store = createDashboardStore();
    seedMachines(store);
    const repo = createRepoStub();
    const client = createClientStub();
    const refreshMachine = vi.fn(async () => {});
    const notify = vi.fn();
    const issue: InboxIssue = {
      issueNumber: 55,
      issueUrl: 'https://github.com/xyashino/gemba/issues/55',
      slug: 'cross-machine-order',
      title: 'Cross machine order',
      line: 'standard',
      priority: 'high',
      state: 'ready',
      body: 'Details',
    };

    await promoteToMachine(
      store,
      repo,
      client,
      refreshMachine,
      { kind: 'issue', issue },
      'vps-1',
      notify,
    );

    expect(repo.acquireRemoteLock).toHaveBeenCalledWith(
      'refs/genba/locks/order-55',
    );
    expect(repo.setIssueLabels).toHaveBeenCalledWith({
      issueNumber: 55,
      add: ['genba:queued', 'genba:host:vps-eu-host'],
      remove: ['genba:running', 'genba:blocked', 'genba:delivered'],
      remoteUrl: 'git@github.com:xyashino/gemba.git',
    });
    expect(client.send).toHaveBeenCalledWith(
      '/api/v1/orders/import',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"projectId":"vps-proj-42"'),
      }),
      'vps-1',
    );
    expect(refreshMachine).toHaveBeenCalledWith('vps-1', notify, {
      forceSnapshot: true,
    });
    expect(store.state.error).toBeNull();
    expect(store.state.promotionError).toBeNull();
    expect(store.state.notice).toContain('vps-eu-host');
  });

  it('surfaces recovery error and unlocks cleanly when HTTP import fails after acquiring remote lock', async () => {
    const store = createDashboardStore();
    seedMachines(store);
    const repo = createRepoStub();
    const client = createClientStub(async () => ({
      ok: false,
      recoverable: false,
      reason: 'HTTP 500 boom',
    }));
    const refreshMachine = vi.fn(async () => {});
    const notify = vi.fn();
    const issue: InboxIssue = {
      issueNumber: 77,
      issueUrl: null,
      slug: 'partial-fail',
      title: 'Partial fail',
      state: 'ready',
    };

    await promoteToMachine(
      store,
      repo,
      client,
      refreshMachine,
      { kind: 'issue', issue },
      'vps-1',
      notify,
    );

    expect(repo.acquireRemoteLock).toHaveBeenCalledWith(
      'refs/genba/locks/order-77',
    );
    expect(store.state.promotionError).toMatchObject({
      machineId: 'vps-1',
      host: 'vps-eu-host',
      lockRefs: ['refs/genba/locks/order-77'],
    });
    expect(store.state.error).toContain('HTTP 500 boom');
    expect(refreshMachine).not.toHaveBeenCalled();

    await unlockFailedPromotion(store, repo, notify);
    expect(repo.releaseRemoteLock).toHaveBeenCalledWith(
      'refs/genba/locks/order-77',
    );
    expect(repo.setIssueLabels).toHaveBeenCalledWith({
      issueNumber: 77,
      add: [],
      remove: ['genba:queued', 'genba:host:vps-eu-host'],
      remoteUrl: 'git@github.com:xyashino/gemba.git',
    });
    expect(store.state.promotionError).toBeNull();
    expect(store.state.error).toBeNull();
  });

  it('reuses existing lock on retry after partial failure and preserves recovery state on repeated failure', async () => {
    const store = createDashboardStore();
    seedMachines(store);
    const repo = createRepoStub();
    let attempts = 0;
    const client = createClientStub(async () => {
      attempts += 1;
      if (attempts <= 2) {
        return {
          ok: false,
          recoverable: false,
          reason: `HTTP 500 attempt ${attempts}`,
        };
      }
      return {
        ok: true,
        status: 200,
        body: JSON.stringify({ imported: 1 }),
      };
    });
    const refreshMachine = vi.fn(async () => {});
    const notify = vi.fn();
    const issue: InboxIssue = {
      issueNumber: 91,
      issueUrl: null,
      slug: 'retry-order',
      title: 'Retry order',
      state: 'ready',
    };

    await promoteToMachine(
      store,
      repo,
      client,
      refreshMachine,
      { kind: 'issue', issue },
      'vps-1',
      notify,
    );
    expect(repo.acquireRemoteLock).toHaveBeenCalledTimes(1);
    expect(store.state.promotionError?.lockRefs).toEqual([
      'refs/genba/locks/order-91',
    ]);

    await promoteToMachine(
      store,
      repo,
      client,
      refreshMachine,
      { kind: 'issue', issue },
      'vps-1',
      notify,
    );
    expect(repo.acquireRemoteLock).toHaveBeenCalledTimes(1);
    expect(store.state.promotionError?.lockRefs).toEqual([
      'refs/genba/locks/order-91',
    ]);
    expect(store.state.error).toContain('HTTP 500 attempt 2');

    await promoteToMachine(
      store,
      repo,
      client,
      refreshMachine,
      { kind: 'issue', issue },
      'vps-1',
      notify,
    );
    expect(repo.acquireRemoteLock).toHaveBeenCalledTimes(1);
    expect(store.state.promotionError).toBeNull();
    expect(store.state.error).toBeNull();
    expect(refreshMachine).toHaveBeenCalledWith('vps-1', notify, {
      forceSnapshot: true,
    });
  });

  it('aborts before labeling or importing when remote lock is already held', async () => {
    const store = createDashboardStore();
    seedMachines(store);
    const repo = createRepoStub({
      acquireRemoteLock: vi.fn(async () => 'already_locked' as const),
    });
    const client = createClientStub();
    const notify = vi.fn();
    const issue: InboxIssue = {
      issueNumber: 88,
      issueUrl: null,
      slug: 'raced-issue',
      state: 'ready',
    };

    await promoteToMachine(
      store,
      repo,
      client,
      vi.fn(async () => {}),
      { kind: 'issue', issue },
      'vps-1',
      notify,
    );

    expect(repo.setIssueLabels).not.toHaveBeenCalled();
    expect(client.send).not.toHaveBeenCalled();
    expect(store.state.promotionError).toBeNull();
    expect(store.state.error).toContain('Already claimed');
  });
});
