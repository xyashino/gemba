import { describe, expect, it, vi } from 'vitest';
import type { ElementBuilder } from 'gpui-kit';

type MockNode = {
  nodeId?: string;
  items: unknown[];
  onClick?: (event: unknown, cx: MockCx) => void;
  [key: string]: unknown;
};

type MockCx = {
  notify: () => void;
  stop_propagation: () => void;
  spawn: (fn: (cx: MockCx) => Promise<void>) => void;
};

const createNode = (): MockNode => {
  const node: MockNode = { items: [] };
  const proxy: MockNode = new Proxy(node, {
    get(target, prop) {
      if (prop === 'id') {
        return (value: string) => {
          target.nodeId = value;
          return proxy;
        };
      }
      if (prop === 'child') {
        return (child: unknown) => {
          target.items.push(child);
          return proxy;
        };
      }
      if (prop === 'children') {
        return (list: unknown[]) => {
          target.items.push(...list);
          return proxy;
        };
      }
      if (prop === 'when') {
        return (condition: boolean, fn: (el: MockNode) => MockNode) =>
          condition ? fn(proxy) : proxy;
      }
      if (prop === 'on_click') {
        return (handler: (event: unknown, cx: MockCx) => void) => {
          target.onClick = handler;
          return proxy;
        };
      }
      if (prop in target) return target[prop as string];
      return () => proxy;
    },
  });
  return proxy;
};

vi.mock('gpui-kit', () => ({
  div: () => createNode(),
  svg: () => createNode(),
}));

vi.mock('gpui-base', () => ({
  h_flex: () => createNode(),
  v_flex: () => createNode(),
}));

import { DARK_PALETTE } from '../configuration/palette.ts';
import { createDashboardFacade, type DashboardFacade } from '../core/facade.ts';
import {
  allIncidents,
  allOrders,
  createDashboardStore,
  localMachine,
  onlineCount,
  orderedMachines,
  vpsMachines,
} from '../core/store.ts';
import {
  createEmptyMachineSession,
  type MachineSession,
  type SnapshotOptions,
} from '../domain/models.ts';
import type { GembaClient } from '../integration/gemba-client.ts';
import type { DashboardRepository } from '../integration/repository.ts';
import { renderStats } from '../presentation/stats-view.ts';

const isMockNode = (value: unknown): value is MockNode =>
  typeof value === 'object' && value !== null && 'items' in value;

const collectText = (node: unknown): string[] => {
  if (typeof node === 'string') return [node];
  if (!isMockNode(node)) return [];
  return node.items.flatMap(collectText);
};

const findById = (node: unknown, id: string): MockNode | undefined => {
  if (!isMockNode(node)) return undefined;
  if (node.nodeId === id) return node;
  for (const child of node.items) {
    const found = findById(child, id);
    if (found) return found;
  }
  return undefined;
};

const createCx = (): MockCx => ({
  notify: vi.fn(),
  stop_propagation: vi.fn(),
  spawn: (fn) => {
    void fn(createCx());
  },
});

const asMock = (el: ElementBuilder): MockNode | undefined =>
  isMockNode(el) ? el : undefined;

const createTestFacade = (sessions: MachineSession[]) => {
  const store = createDashboardStore();
  for (const session of sessions) {
    store.state.machines[session.id] = session;
  }
  const selectStatsRange = vi.fn<DashboardFacade['selectStatsRange']>(
    async (range) => {
      store.state.statsRange = range;
    },
  );
  const facade: DashboardFacade = {
    state: store.state,
    isLoading: false,
    pendingRefresh: false,
    usesTunnel: false,
    isPaused: false,
    target: () => ({ machine: null, cwd: null }),
    localMachine: () => localMachine(store.state),
    vpsMachines: () => vpsMachines(store.state),
    allMachines: () => orderedMachines(store.state),
    allOrders: () => allOrders(store.state),
    allIncidents: () => allIncidents(store.state),
    onlineCount: () => onlineCount(store.state),
    syncPool: async () => {},
    refresh: async () => {},
    connect: async () => {},
    connectMachine: async () => {},
    disconnect: async () => {},
    disconnectMachine: async () => {},
    scaleMachineCells: async () => {},
    stopMachine: async () => {},
    startMachine: async () => {},
    updateMachine: async () => {},
    pause: async () => {},
    resume: async () => {},
    selectTarget: async () => {},
    toggleTargetPicker: () => {},
    closeTargetPicker: () => {},
    loadOrderDetail: async () => {},
    act: async () => {},
    pullRepo: async () => {},
    openUrl: () => {},
    selectTab: () => {},
    selectMachineFilter: () => {},
    selectRepoFilter: () => {},
    openMachinePicker: async () => {},
    closeMachinePicker: () => {},
    promoteToMachine: async () => {},
    unlockFailedPromotion: async () => {},
    selectFilter: () => {},
    selectActivityFilter: () => {},
    selectPage: () => {},
    selectHistoryFilter: () => {},
    selectHistoryPage: () => {},
    selectStatsRange,
    toggleOrder: async () => {},
    togglePlanCollapsed: () => {},
    selectInboxIssue: () => {},
    armConfirm: () => {},
    openPrPreview: async () => {},
    closePrPreview: () => {},
    setPreviewMergeMethod: () => {},
    cancelPreviewMerge: () => {},
    triggerPreviewMerge: async () => {},
    triggerPreviewRebase: async () => {},
    openPreviewUrl: async () => {},
  };
  return { facade, state: store.state, selectStatsRange };
};

const createRepoStub = (
  getSnapshotImpl: (opts: SnapshotOptions) => Promise<{
    code: number;
    stdout: string;
    stderr: string;
  }>,
): DashboardRepository => ({
  runGemba: async () => ({ code: 0, stdout: '{}', stderr: '' }),
  getChecks: async () => null,
  getInbox: async () => null,
  getOpenPrs: async () => null,
  syncPrs: async () => null,
  getSnapshot: getSnapshotImpl,
  getOrderDetail: async () => ({ code: 0, stdout: '{}', stderr: '' }),
  getPrView: async () => ({ code: 0, stdout: '{}', stderr: '' }),
  mergePr: async () => ({ code: 0, stdout: '{}', stderr: '' }),
  rebasePr: async () => ({ code: 0, stdout: '{}', stderr: '' }),
  pullRepo: async () => ({ code: 0, stdout: '', stderr: '' }),
  openUrl: async () => ({ code: 0, stdout: '', stderr: '' }),
});

describe('stats view', () => {
  it('renders separate stats cards ordered local first then vps alphabetically', () => {
    const local = createEmptyMachineSession({ machine: null, cwd: '/repo' });
    local.version = '1.2.3 (abc)';
    local.connection = { state: 'live', seq: 5, activity: 'streaming' };
    local.stats = {
      totals: {
        orders: 4,
        jobs: 10,
        passedJobs: 8,
        failedJobs: 2,
        retries: 1,
        envErrorJobs: 0,
        flakyChecks: 2,
        durationMs: 125_000,
        costUsd: 1.5,
        ordersByStatus: { delivered: 2, merged: 2 },
        usage: { inputTokens: 1200, outputTokens: 300 },
      },
      byLine: [
        {
          line: 'standard',
          orders: 4,
          jobs: 10,
          passRate: 0.8,
          retries: 1,
          flakyChecks: 2,
          durationMs: 125_000,
          costUsd: 1.5,
        },
      ],
      byRunnerModel: [
        {
          runner: 'claude',
          model: 'sonnet',
          jobs: 10,
          failures: 2,
          envErrorJobs: 0,
          durationMs: 125_000,
          costUsd: 1.5,
        },
      ],
      topOrders: [
        {
          slug: 'alpha-order',
          line: 'standard',
          status: 'delivered',
          jobs: 3,
          retries: 1,
          durationMs: 60_000,
          costUsd: 0.75,
        },
      ],
    };

    const vpsZeta = createEmptyMachineSession({
      machine: 'vps-zeta',
      cwd: null,
    });
    vpsZeta.version = '1.3.0';
    vpsZeta.connection = { state: 'live', seq: 9, activity: 'streaming' };
    vpsZeta.stats = {
      totals: {
        orders: 2,
        jobs: 5,
        passedJobs: 5,
        failedJobs: 0,
        retries: 0,
        envErrorJobs: 0,
        flakyChecks: 0,
        durationMs: 60_000,
        costUsd: 0.42,
        ordersByStatus: { merged: 2 },
        usage: { inputTokens: 500, outputTokens: 100 },
      },
    };

    const vpsAlpha = createEmptyMachineSession({
      machine: 'vps-alpha',
      cwd: null,
    });
    vpsAlpha.connection = { state: 'live', seq: 3, activity: 'streaming' };
    vpsAlpha.stats = {
      totals: {
        orders: 1,
        jobs: 2,
        passedJobs: 2,
        failedJobs: 0,
        retries: 0,
        envErrorJobs: 0,
        flakyChecks: 0,
        durationMs: 30_000,
        costUsd: 0.1234,
        ordersByStatus: { running: 1 },
        usage: { inputTokens: 200, outputTokens: 50 },
      },
    };

    const { facade } = createTestFacade([vpsZeta, local, vpsAlpha]);
    const tree = asMock(renderStats(facade, DARK_PALETTE));

    const localSection = findById(tree, 'stats-section-local');
    const vpsSection = findById(tree, 'stats-section-vps');
    expect(findById(localSection, 'stats-machine-card-local')).toBeDefined();
    expect(findById(localSection, 'stats-machine-version-local')).toBeDefined();
    expect(collectText(localSection)).toContain('1.2.3');
    expect(collectText(localSection)).toContain('standard');
    expect(collectText(localSection)).toContain('claude / sonnet');
    expect(collectText(localSection)).toContain('alpha-order');
    expect(collectText(localSection)).toContain('$1.50');
    expect(collectText(localSection)).toContain('1.2k in / 300 out');

    const vpsCardIds = (vpsSection?.items ?? [])
      .filter(isMockNode)
      .map((node) => node.nodeId)
      .filter(
        (id): id is string =>
          typeof id === 'string' && id.startsWith('stats-machine-card-'),
      );
    expect(vpsCardIds).toEqual([
      'stats-machine-card-vps-alpha',
      'stats-machine-card-vps-zeta',
    ]);
    expect(collectText(vpsSection)).toContain('$0.4200');
    expect(collectText(vpsSection)).toContain('$0.1234');
  });

  it('shows degraded fallback states without hiding healthy machine stats', () => {
    const local = createEmptyMachineSession({ machine: null, cwd: '/repo' });
    local.connection = { state: 'live', seq: 1, activity: 'streaming' };
    local.stats = {
      totals: {
        orders: 3,
        jobs: 6,
        passedJobs: 6,
        failedJobs: 0,
        costUsd: 0.5,
      },
    };

    const offline = createEmptyMachineSession({
      machine: 'vps-offline',
      cwd: null,
    });
    offline.connection = { state: 'machine_offline', reason: 'unreachable' };

    const login = createEmptyMachineSession({
      machine: 'vps-login',
      cwd: null,
    });
    login.connection = { state: 'needs_login', command: 'ssh vps-login' };

    const stopped = createEmptyMachineSession({
      machine: 'vps-stopped',
      cwd: null,
    });
    stopped.connection = { state: 'no_daemon' };

    const { facade } = createTestFacade([local, offline, login, stopped]);
    const tree = asMock(renderStats(facade, DARK_PALETTE));

    expect(collectText(findById(tree, 'stats-machine-card-local'))).toContain(
      '$0.5000',
    );
    expect(
      collectText(findById(tree, 'stats-machine-empty-vps-offline')),
    ).toContain('No stats available while offline: unreachable');
    expect(
      collectText(findById(tree, 'stats-machine-empty-vps-login')),
    ).toContain('No stats available until logged in: ssh vps-login');
    expect(
      collectText(findById(tree, 'stats-machine-empty-vps-stopped')),
    ).toContain('No stats available while factory is stopped.');
  });

  it('renders zeroed cards safely when usage and cost are missing', () => {
    const local = createEmptyMachineSession({ machine: null, cwd: '/repo' });
    local.connection = { state: 'live', seq: 1, activity: 'streaming' };
    local.stats = { totals: {} };

    const vps = createEmptyMachineSession({ machine: 'vps-empty', cwd: null });
    vps.connection = { state: 'live', seq: 1, activity: 'streaming' };
    vps.stats = null;

    const { facade } = createTestFacade([local, vps]);
    const tree = asMock(renderStats(facade, DARK_PALETTE));

    const localText = collectText(findById(tree, 'stats-machine-card-local'));
    expect(localText.join(' ')).not.toContain('NaN');
    expect(localText).toContain('$0.00');
    expect(localText).toContain('0s');
    expect(localText).toContain('0 in / 0 out');

    expect(
      collectText(findById(tree, 'stats-machine-empty-vps-empty')),
    ).toContain('No stats recorded for the selected range.');
  });

  it('triggers selectStatsRange when clicking a range button', async () => {
    const local = createEmptyMachineSession({ machine: null, cwd: '/repo' });
    local.connection = { state: 'live', seq: 1, activity: 'streaming' };
    const { facade, selectStatsRange } = createTestFacade([local]);
    const tree = asMock(renderStats(facade, DARK_PALETTE));

    const btn7d = findById(tree, 'stats-range-7d');
    expect(btn7d).toBeDefined();
    btn7d?.onClick?.({}, createCx());
    await Promise.resolve();
    expect(selectStatsRange).toHaveBeenCalledWith('7d', expect.any(Function));
  });

  it('refreshes all live machines with the selected stats range without disconnecting streams', async () => {
    const store = createDashboardStore();
    const local = createEmptyMachineSession({ machine: null, cwd: '/repo' });
    local.connection = { state: 'live', seq: 2, activity: 'streaming' };
    const vps = createEmptyMachineSession({ machine: 'vps-eu', cwd: null });
    vps.connection = { state: 'live', seq: 4, activity: 'streaming' };
    const offline = createEmptyMachineSession({
      machine: 'vps-down',
      cwd: null,
    });
    offline.connection = { state: 'machine_offline', reason: 'timeout' };

    store.state.machines = {
      [local.id]: local,
      [vps.id]: vps,
      [offline.id]: offline,
    };

    const calls: SnapshotOptions[] = [];
    const repo = createRepoStub(async (opts) => {
      calls.push(opts);
      const isLocal = opts.machineId === 'local';
      return {
        code: 0,
        stderr: '',
        stdout: JSON.stringify({
          seq: isLocal ? 10 : 20,
          queue: { desired: 1, cells: [], orders: [] },
          incidents: [],
          activity: [],
          stats: {
            totals: {
              orders: isLocal ? 3 : 7,
              jobs: isLocal ? 4 : 9,
              passedJobs: isLocal ? 4 : 8,
              failedJobs: isLocal ? 0 : 1,
              costUsd: isLocal ? 1.2 : 2.5,
            },
          },
        }),
      };
    });

    const disconnectMock = vi.fn(async () => {});
    const client: GembaClient = {
      url: null,
      connected: true,
      connectedFor: () => true,
      connect: async () => ({ status: 'no_daemon' }),
      disconnect: disconnectMock,
      send: async () => ({ ok: false, recoverable: false, reason: 'unused' }),
      subscribeEvents: async () => {},
    };

    const facade = createDashboardFacade(
      store,
      repo,
      () => ({ machine: null, cwd: '/repo' }),
      { client },
    );

    const notify = vi.fn();
    await facade.selectStatsRange('7d', notify);

    expect(store.state.statsRange).toBe('7d');
    expect(calls.map((c) => c.machineId).sort()).toEqual(['local', 'vps-eu']);
    for (const call of calls) {
      expect(call.statsRange).toBe('7d');
      expect(call.sinceSeq).toBeNull();
    }
    expect(store.state.machines.local?.stats?.totals?.orders).toBe(3);
    expect(store.state.machines['vps-eu']?.stats?.totals?.orders).toBe(7);
    expect(disconnectMock).not.toHaveBeenCalled();
  });
});
