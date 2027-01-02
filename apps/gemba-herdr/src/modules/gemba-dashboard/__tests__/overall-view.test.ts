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

const runMock = vi.fn();
const spacesMock = vi.fn(() => [
  { id: 'sp-1', name: 'genba:cell-1', machine: null },
  { id: 'sp-2', name: 'genba:cell-vps', machine: 'vps-eu' },
]);

vi.mock('gpui-kit', () => ({
  div: () => createNode(),
  svg: () => createNode(),
}));

vi.mock('gpui-base', () => ({
  h_flex: () => createNode(),
  v_flex: () => createNode(),
}));

vi.mock('herdr', () => ({
  run: (...args: unknown[]) => runMock(...args),
  spaces: () => spacesMock(),
}));

import { TABS } from '../configuration/constraints.ts';
import { DARK_PALETTE } from '../configuration/palette.ts';
import type { DashboardFacade } from '../core/facade.ts';
import {
  allIncidents,
  allOrders,
  createDashboardStore,
  localMachine,
  onlineCount,
  vpsMachines,
} from '../core/store.ts';
import { createEmptyMachineSession } from '../domain/models.ts';
import { renderHeader } from '../presentation/header.ts';
import { renderOverall } from '../presentation/overall-view.ts';
import { renderTabs } from '../presentation/tabs.ts';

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

const findIndexOfId = (node: MockNode | undefined, id: string): number =>
  node
    ? node.items.findIndex((child) => isMockNode(child) && child.nodeId === id)
    : -1;

const createCx = (): MockCx => ({
  notify: vi.fn(),
  stop_propagation: vi.fn(),
  spawn: (fn) => {
    void fn(createCx());
  },
});

const asMock = (el: ElementBuilder): MockNode | undefined =>
  isMockNode(el) ? el : undefined;

const createTestFacade = () => {
  const { state } = createDashboardStore();
  const scaleMachineCells = vi.fn<DashboardFacade['scaleMachineCells']>(
    async () => {},
  );
  const stopMachine = vi.fn<DashboardFacade['stopMachine']>(async () => {});
  const startMachine = vi.fn<DashboardFacade['startMachine']>(async () => {});
  const updateMachine = vi.fn<DashboardFacade['updateMachine']>(async () => {});
  const connectMachine = vi.fn<DashboardFacade['connectMachine']>(
    async () => {},
  );
  const selectTab = vi.fn<DashboardFacade['selectTab']>((tab) => {
    state.tab = tab;
  });
  const selectTarget = vi.fn<DashboardFacade['selectTarget']>(async () => {});
  const armConfirm = vi.fn<DashboardFacade['armConfirm']>((key) => {
    state.confirmKey = key;
  });
  const facade: DashboardFacade = {
    state,
    isLoading: false,
    pendingRefresh: false,
    usesTunnel: false,
    isPaused: false,
    target: () => ({ machine: null, cwd: '/repo' }),
    localMachine: () => localMachine(state),
    vpsMachines: () => vpsMachines(state),
    allMachines: () => [],
    allOrders: () => allOrders(state),
    allIncidents: () => allIncidents(state),
    onlineCount: () => onlineCount(state),
    syncPool: async () => {},
    refresh: async () => {},
    connect: async () => {},
    connectMachine,
    disconnect: async () => {},
    disconnectMachine: async () => {},
    scaleMachineCells,
    stopMachine,
    startMachine,
    updateMachine,
    pause: async () => {},
    resume: async () => {},
    selectTarget,
    loadOrderDetail: async () => {},
    act: async () => {},
    openUrl: () => {},
    selectTab,
    selectMachineFilter: () => {},
    selectRepoFilter: () => {},
    openMachinePicker: async () => {},
    closeMachinePicker: () => {},
    promoteToMachine: async () => {},
    unlockFailedPromotion: async () => {},
    selectActivityFilter: () => {},
    selectHistoryFilter: () => {},
    selectHistoryPage: () => {},
    selectStatsRange: async () => {},
    toggleOrder: async () => {},
    togglePlanCollapsed: () => {},
    selectInboxIssue: () => {},
    armConfirm,
    openPrPreview: async () => {},
    closePrPreview: () => {},
    setPreviewMergeMethod: () => {},
    cancelPreviewMerge: () => {},
    triggerPreviewMerge: async () => {},
    triggerPreviewRebase: async () => {},
    openPreviewUrl: async () => {},
  };
  return {
    facade,
    state,
    scaleMachineCells,
    stopMachine,
    startMachine,
    updateMachine,
    connectMachine,
    selectTab,
    selectTarget,
    armConfirm,
  };
};

describe('overall tab and minimal header', () => {
  it('sets Overall as the first and default tab', () => {
    expect(TABS[0]).toEqual({ id: 'overall', label: 'Overall' });
    const { state } = createDashboardStore();
    expect(state.tab).toBe('overall');
  });

  it('renders minimal header with online count and refresh only', () => {
    const { facade, state } = createTestFacade();
    const local = createEmptyMachineSession({ machine: null, cwd: '/repo' });
    local.connection = { state: 'live', seq: 2, activity: 'streaming' };
    const vps = createEmptyMachineSession({ machine: 'vps-eu', cwd: '/srv' });
    vps.connection = { state: 'no_daemon' };
    state.machines = { local, 'vps-eu': vps };

    const header = asMock(renderHeader(facade, DARK_PALETTE));
    const text = collectText(header);
    expect(text).toContain('Floor');
    expect(text).toContain('1/2 machines online');
    expect(text).toContain('Refresh');
    expect(findById(header, 'target-picker-trigger')).toBeUndefined();
    expect(findById(header, 'gemba-new-order')).toBeUndefined();
    expect(findById(header, 'gemba-pull')).toBeUndefined();
    expect(findById(header, 'gemba-sync')).toBeUndefined();
    expect(findById(header, 'gemba-rebase')).toBeUndefined();
    expect(findById(header, 'gemba-clean')).toBeUndefined();
    expect(findById(header, 'scale-up')).toBeUndefined();
    expect(findById(header, 'gemba-start')).toBeUndefined();
    expect(findById(header, 'gemba-stop')).toBeUndefined();
  });

  it('aggregates Queue, History, and Incidents tab badges across the machine pool', () => {
    const { facade, state } = createTestFacade();
    const local = createEmptyMachineSession({ machine: null, cwd: '/repo' });
    local.orders = [{ slug: 'ord-a', status: 'running' }];
    local.incidents = [{ id: 'inc-1', reason: 'timeout' }];
    const vps = createEmptyMachineSession({ machine: 'vps-eu', cwd: '/srv' });
    vps.orders = [
      { slug: 'ord-b', status: 'queued' },
      { slug: 'ord-c', status: 'merged' },
    ];
    vps.incidents = [{ id: 'inc-2', reason: 'crash' }];
    state.machines = { local, 'vps-eu': vps };

    const tabs = asMock(renderTabs(facade, DARK_PALETTE));
    expect(collectText(findById(tabs, 'tab-overall'))).toEqual(['Overall']);
    expect(collectText(findById(tabs, 'tab-queue'))).toEqual(['Queue', '2']);
    expect(collectText(findById(tabs, 'tab-history'))).toEqual([
      'History',
      '1',
    ]);
    expect(collectText(findById(tabs, 'tab-incidents'))).toEqual([
      'Incidents',
      '2',
    ]);
  });

  it('renders LOCAL before VPS with versions, per-machine stats, repos, cells, and controls', () => {
    runMock.mockClear();
    const {
      facade,
      state,
      scaleMachineCells,
      stopMachine,
      startMachine,
      connectMachine,
      selectTab,
      selectTarget,
    } = createTestFacade();

    const local = createEmptyMachineSession({ machine: null, cwd: '/repo' });
    local.connection = { state: 'live', seq: 5, activity: 'streaming' };
    local.version = '0.2.0 (abc123)';
    local.desiredCells = 2;
    local.orders = [
      { slug: 'r1', status: 'running' },
      { slug: 'q1', status: 'queued' },
    ];
    local.stats = {
      totals: {
        costUsd: 1.25,
        durationMs: 65000,
        jobs: 4,
        passedJobs: 3,
      },
    };
    local.projects = [
      {
        id: 'proj-1',
        name: 'genba',
        adapter: 'git-forge',
        rootPath: '/repo',
        maxCells: 3,
      },
    ];
    local.cells = [{ cellId: 'cell-1', state: 'idle' }];

    const vpsStopped = createEmptyMachineSession({
      machine: 'vps-alpha',
      cwd: '/srv/a',
    });
    vpsStopped.connection = { state: 'no_daemon' };

    const vpsOffline = createEmptyMachineSession({
      machine: 'vps-beta',
      cwd: '/srv/b',
    });
    vpsOffline.connection = {
      state: 'machine_offline',
      reason: 'ssh timeout',
    };

    const vpsLogin = createEmptyMachineSession({
      machine: 'vps-gamma',
      cwd: '/srv/g',
    });
    vpsLogin.connection = {
      state: 'needs_login',
      command: 'hc machine login vps-gamma',
    };

    state.machines = {
      'vps-beta': vpsOffline,
      'vps-alpha': vpsStopped,
      'vps-gamma': vpsLogin,
      local,
    };

    const view = asMock(renderOverall(facade, DARK_PALETTE));
    const localIdx = findIndexOfId(view, 'overall-section-local');
    const vpsIdx = findIndexOfId(view, 'overall-section-vps');
    expect(localIdx).toBeGreaterThanOrEqual(0);
    expect(vpsIdx).toBeGreaterThan(localIdx);

    const localText = collectText(findById(view, 'machine-card-local'));
    expect(localText).toContain('0.2.0');
    expect(localText).toContain('genba');
    expect(localText).toContain('cell-1');
    expect(localText).toContain('$1.25');
    expect(localText).toContain('1m 5s');
    expect(localText).toContain('3/4 jobs');

    const stoppedText = collectText(findById(view, 'machine-card-vps-alpha'));
    expect(stoppedText).toContain('version unknown');
    expect(stoppedText).toContain('Factory stopped');
    expect(stoppedText).toContain('Start');

    const offlineText = collectText(findById(view, 'machine-card-vps-beta'));
    expect(offlineText).toContain('Offline: ssh timeout');
    expect(offlineText).toContain('Retry');

    const loginText = collectText(findById(view, 'machine-card-vps-gamma'));
    expect(loginText).toContain('Login required: hc machine login vps-gamma');
    expect(loginText).toContain('Retry');

    const cx = createCx();
    findById(view, 'machine-scale-up-local')?.onClick?.(undefined, cx);
    expect(scaleMachineCells).toHaveBeenCalledWith(
      'local',
      3,
      expect.any(Function),
    );

    findById(view, 'machine-scale-down-local')?.onClick?.(undefined, cx);
    expect(scaleMachineCells).toHaveBeenCalledWith(
      'local',
      1,
      expect.any(Function),
    );

    findById(view, 'machine-stop-local')?.onClick?.(undefined, cx);
    expect(stopMachine).not.toHaveBeenCalled();
    const armed = asMock(renderOverall(facade, DARK_PALETTE));
    findById(armed, 'machine-stop-local')?.onClick?.(undefined, cx);
    expect(stopMachine).toHaveBeenCalledWith('local', expect.any(Function));

    findById(view, 'machine-start-vps-alpha')?.onClick?.(undefined, cx);
    expect(startMachine).toHaveBeenCalledWith(
      'vps-alpha',
      expect.any(Function),
    );

    findById(view, 'machine-retry-vps-beta')?.onClick?.(undefined, cx);
    expect(connectMachine).toHaveBeenCalledWith(
      { machine: 'vps-beta', cwd: '/srv/b' },
      expect.any(Function),
    );

    findById(view, 'open-cell-local-cell-1')?.onClick?.(undefined, cx);
    expect(runMock).toHaveBeenCalledWith('space.select', { id: 'sp-1' });

    findById(view, 'inspect-cell-local-cell-1')?.onClick?.(undefined, cx);
    expect(selectTab).toHaveBeenCalledWith('activity');
    expect(selectTarget).toHaveBeenCalledWith(
      { machine: null, cwd: '/repo' },
      expect.any(Function),
    );
  });

  it('requires two-click confirmation for Update and disables it for offline or needs_login machines', () => {
    const { facade, state, updateMachine } = createTestFacade();

    const local = createEmptyMachineSession({ machine: null, cwd: '/repo' });
    local.connection = { state: 'live', seq: 5, activity: 'streaming' };
    local.version = '0.3.5';

    const vpsStopped = createEmptyMachineSession({
      machine: 'vps-alpha',
      cwd: '/srv/a',
    });
    vpsStopped.connection = { state: 'no_daemon' };

    const vpsOffline = createEmptyMachineSession({
      machine: 'vps-beta',
      cwd: '/srv/b',
    });
    vpsOffline.connection = {
      state: 'machine_offline',
      reason: 'ssh timeout',
    };

    const vpsLogin = createEmptyMachineSession({
      machine: 'vps-gamma',
      cwd: '/srv/g',
    });
    vpsLogin.connection = {
      state: 'needs_login',
      command: 'hc machine login vps-gamma',
    };

    state.machines = {
      local,
      'vps-alpha': vpsStopped,
      'vps-beta': vpsOffline,
      'vps-gamma': vpsLogin,
    };

    const view = asMock(renderOverall(facade, DARK_PALETTE));
    const cx = createCx();

    expect(collectText(findById(view, 'machine-update-local'))).toEqual([
      'Update',
    ]);
    expect(collectText(findById(view, 'machine-update-vps-alpha'))).toEqual([
      'Update',
    ]);
    findById(view, 'machine-update-vps-beta')?.onClick?.(undefined, cx);
    findById(view, 'machine-update-vps-gamma')?.onClick?.(undefined, cx);
    expect(state.confirmKey).toBeNull();
    expect(updateMachine).not.toHaveBeenCalled();

    findById(view, 'machine-update-local')?.onClick?.(undefined, cx);
    expect(updateMachine).not.toHaveBeenCalled();

    const armed = asMock(renderOverall(facade, DARK_PALETTE));
    expect(collectText(findById(armed, 'machine-update-local'))).toEqual([
      'Confirm update?',
    ]);
    findById(armed, 'machine-update-local')?.onClick?.(undefined, cx);
    expect(updateMachine).toHaveBeenCalledWith('local', expect.any(Function));
  });

  it('hides the unused __default__ placeholder project in Overall repos and shows it if it owns an order', () => {
    const { facade, state } = createTestFacade();
    const local = createEmptyMachineSession({ machine: null, cwd: '/repo' });
    local.connection = { state: 'live', seq: 1, activity: 'streaming' };
    local.projects = [
      {
        id: 'default',
        name: 'default',
        adapter: 'git-forge',
        rootPath: '__default__',
        maxCells: 1,
      },
      {
        id: 'proj-1',
        name: 'genba',
        adapter: 'git-forge',
        rootPath: '/repo',
        maxCells: 2,
      },
    ];
    state.machines = { local };

    const unusedView = asMock(renderOverall(facade, DARK_PALETTE));
    const unusedText = collectText(findById(unusedView, 'machine-card-local'));
    expect(unusedText).toContain('REPOS (1)');
    expect(findById(unusedView, 'machine-repo-local-default')).toBeUndefined();
    expect(findById(unusedView, 'machine-repo-local-proj-1')).toBeDefined();

    local.orders = [{ slug: 'legacy', status: 'queued', projectId: 'default' }];
    const usedView = asMock(renderOverall(facade, DARK_PALETTE));
    const usedText = collectText(findById(usedView, 'machine-card-local'));
    expect(usedText).toContain('REPOS (2)');
    expect(findById(usedView, 'machine-repo-local-default')).toBeDefined();
  });
});
