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
}));

vi.mock('gpui-base', () => ({
  h_flex: () => createNode(),
  v_flex: () => createNode(),
}));

vi.mock('herdr', () => ({
  run: vi.fn(),
  spaces: vi.fn(() => []),
}));

import { DARK_PALETTE } from '../configuration/palette.ts';
import type { DashboardFacade } from '../core/facade.ts';
import { createDashboardStore } from '../core/store.ts';
import type {
  DashboardState,
  InboxIssue,
  OrderItem,
} from '../domain/models.ts';
import { renderHistory } from '../presentation/history-view.ts';
import { renderAwaitingColumn } from '../presentation/queue/awaiting-column.ts';
import { renderSelectedInboxDetail } from '../presentation/queue/inbox-detail.ts';
import { renderKanbanColumn } from '../presentation/queue/kanban-column.ts';
import { renderKanbanCard } from '../presentation/queue/order-card.ts';
import { renderSelectedDetail } from '../presentation/queue/order-detail.ts';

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

const createFacade = (stateOverrides: Partial<DashboardState> = {}) => {
  const { state } = createDashboardStore();
  Object.assign(state, stateOverrides);
  const act = vi.fn<DashboardFacade['act']>(async () => {});
  const toggleOrder = vi.fn<DashboardFacade['toggleOrder']>(async () => {});
  const togglePlanCollapsed = vi.fn<DashboardFacade['togglePlanCollapsed']>();
  const armConfirm = vi.fn<DashboardFacade['armConfirm']>((key) => {
    state.confirmKey = key;
  });
  const selectInboxIssue = vi.fn<DashboardFacade['selectInboxIssue']>();
  const openUrl = vi.fn<DashboardFacade['openUrl']>();
  const openMachinePicker = vi.fn<DashboardFacade['openMachinePicker']>(
    async () => {},
  );
  const selectMachineFilter = vi.fn<DashboardFacade['selectMachineFilter']>();
  const selectRepoFilter = vi.fn<DashboardFacade['selectRepoFilter']>();
  const closeMachinePicker = vi.fn<DashboardFacade['closeMachinePicker']>();
  const promoteToMachine = vi.fn<DashboardFacade['promoteToMachine']>(
    async () => {},
  );
  const unlockFailedPromotion = vi.fn<DashboardFacade['unlockFailedPromotion']>(
    async () => {},
  );
  const facade: DashboardFacade = {
    state,
    isLoading: false,
    pendingRefresh: false,
    usesTunnel: false,
    isPaused: false,
    target: () => ({ machine: null, cwd: '/repo' }),
    localMachine: () => null,
    vpsMachines: () => [],
    allMachines: () => Object.values(state.machines),
    allOrders: () => [],
    allIncidents: () => [],
    onlineCount: () => 0,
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
    loadOrderDetail: async () => {},
    act,
    openUrl,
    selectTab: () => {},
    selectMachineFilter,
    selectRepoFilter,
    openMachinePicker,
    closeMachinePicker,
    promoteToMachine,
    unlockFailedPromotion,
    selectActivityFilter: () => {},
    selectHistoryFilter: () => {},
    selectHistoryPage: () => {},
    selectStatsRange: async () => {},
    toggleOrder,
    togglePlanCollapsed,
    selectInboxIssue,
    armConfirm,
  };
  return {
    facade,
    state,
    act,
    toggleOrder,
    togglePlanCollapsed,
    armConfirm,
    selectInboxIssue,
    openUrl,
    openMachinePicker,
    selectMachineFilter,
    selectRepoFilter,
    closeMachinePicker,
    promoteToMachine,
    unlockFailedPromotion,
  };
};

const asMock = (el: ElementBuilder): MockNode | undefined =>
  isMockNode(el) ? el : undefined;

describe('queue presentation helpers', () => {
  it('renders awaiting column empty state and opens machine picker for importable issue actions', () => {
    const { facade, openMachinePicker, selectInboxIssue, openUrl } =
      createFacade();
    const empty = asMock(renderAwaitingColumn(facade, [], [], DARK_PALETTE));
    expect(collectText(empty)).toContain('No awaiting issues.');

    const issue: InboxIssue = {
      issueNumber: 12,
      issueUrl: 'https://github.com/xyashino/gemba/issues/12',
      slug: 'fix-login',
      title: 'Fix login',
      state: 'ready',
      line: 'standard',
    };
    const col = asMock(
      renderAwaitingColumn(facade, [issue], [issue], DARK_PALETTE),
    );
    const text = collectText(col);
    expect(text).toContain('Awaiting');
    expect(text).toContain('fix-login');
    expect(text).toContain('Add all');
    expect(text).toContain('-> Queue');

    const cx = createCx();
    findById(col, 'awaiting-12')?.onClick?.(undefined, cx);
    expect(selectInboxIssue).toHaveBeenCalledWith(12);

    findById(col, 'awaiting-issue-12')?.onClick?.(undefined, cx);
    expect(openUrl).toHaveBeenCalledWith(issue.issueUrl);

    findById(col, 'awaiting-add-12')?.onClick?.(undefined, cx);
    expect(openMachinePicker).toHaveBeenCalledWith(
      { kind: 'issue', issue },
      expect.any(Function),
    );
  });

  it('renders selected inbox detail with sync action for updated issues and close action', () => {
    const { facade, openMachinePicker, selectInboxIssue, openUrl } =
      createFacade();
    const issue: InboxIssue = {
      issueNumber: 7,
      issueUrl: 'https://github.com/xyashino/gemba/issues/7',
      slug: 'sync-me',
      title: 'Sync me',
      state: 'updated',
      line: 'standard',
      priority: 'high',
      parentSlug: 'parent-order',
      error: 'Needs sync',
      body: 'Issue body text',
    };
    const view = asMock(renderSelectedInboxDetail(facade, issue, DARK_PALETTE));
    const text = collectText(view);
    expect(text).toContain('sync-me');
    expect(text).toContain('Sync');
    expect(text).toContain('Needs sync');
    expect(text).toContain('Issue body text');

    const cx = createCx();
    findById(view, 'awaiting-detail-add-7')?.onClick?.(undefined, cx);
    expect(openMachinePicker).toHaveBeenCalledWith(
      { kind: 'issue', issue },
      expect.any(Function),
    );

    findById(view, 'awaiting-detail-issue-7')?.onClick?.(undefined, cx);
    expect(openUrl).toHaveBeenCalledWith(issue.issueUrl);

    findById(view, 'awaiting-detail-close-7')?.onClick?.(undefined, cx);
    expect(selectInboxIssue).toHaveBeenCalledWith(7);
  });

  it('renders kanban column empty state and populated card count', () => {
    const { facade } = createFacade();
    const empty = asMock(
      renderKanbanColumn(
        facade,
        { id: 'queued', label: 'Queued' },
        [],
        [],
        DARK_PALETTE,
      ),
    );
    expect(collectText(empty)).toContain('No orders.');
    expect(collectText(empty)).toContain('0');

    const order: OrderItem = {
      slug: 'alpha',
      status: 'running',
      title: 'Alpha task',
    };
    const populated = asMock(
      renderKanbanColumn(
        facade,
        { id: 'running', label: 'Running' },
        [order],
        [],
        DARK_PALETTE,
      ),
    );
    expect(collectText(populated)).toContain('Running');
    expect(collectText(populated)).toContain('1');
    expect(collectText(populated)).toContain('alpha');
  });

  it('renders kanban card metadata, CI badge, mergeable badge, and Open PR link without AI Rebase when mergeable', () => {
    const { facade, toggleOrder, openUrl } = createFacade({
      checksBySlug: {
        'delivered-1': { slug: 'delivered-1', state: 'passing' },
      },
    });
    const order: OrderItem = {
      slug: 'delivered-1',
      status: 'delivered',
      title: 'Ship dashboard slim',
      line: 'standard',
      isDraft: true,
      mergeable: 'mergeable',
      issueNumber: 55,
      issueUrl: 'https://github.com/xyashino/gemba/issues/55',
      prNumber: 99,
      prUrl: 'https://github.com/xyashino/gemba/pull/99',
    };
    const card = asMock(renderKanbanCard(facade, order, [], DARK_PALETTE));
    const text = collectText(card);
    expect(text).toContain('delivered-1');
    expect(text).toContain('Ship dashboard slim');
    expect(text).toContain('draft');
    expect(text).toContain('mergeable');
    expect(text).toContain('CI: passing');
    expect(text).toContain('Open PR ↗');
    expect(text).not.toContain('Preview PR');
    expect(findById(card, 'card-rebase-delivered-1')).toBeUndefined();

    const cx = createCx();
    findById(card, 'order-delivered-1')?.onClick?.(undefined, cx);
    expect(toggleOrder).toHaveBeenCalledWith(
      'delivered-1',
      expect.any(Function),
    );

    findById(card, 'card-issue-delivered-1')?.onClick?.(undefined, cx);
    expect(openUrl).toHaveBeenCalledWith(order.issueUrl);

    findById(card, 'card-pr-delivered-1')?.onClick?.(undefined, cx);
    expect(openUrl).toHaveBeenCalledWith(order.prUrl);

    openUrl.mockClear();
    toggleOrder.mockClear();
    const openCx = createCx();
    findById(card, 'card-open-pr-delivered-1')?.onClick?.(undefined, openCx);
    expect(openCx.stop_propagation).toHaveBeenCalled();
    expect(openUrl).toHaveBeenCalledWith(order.prUrl);
    expect(toggleOrder).not.toHaveBeenCalled();
  });

  it('shows AI Rebase on conflicting delivered card, stops propagation, and disables when busy', () => {
    const order: OrderItem = {
      slug: 'conflict-1',
      status: 'delivered',
      title: 'Conflicting PR',
      prNumber: 123,
      prUrl: 'https://github.com/xyashino/gemba/pull/123',
      mergeable: 'conflicting',
    };
    const { facade, act, toggleOrder } = createFacade();
    const card = asMock(renderKanbanCard(facade, order, [], DARK_PALETTE));
    const text = collectText(card);
    expect(text).toContain('conflicting');
    expect(text).toContain('AI Rebase');

    const cx = createCx();
    findById(card, 'card-rebase-conflict-1')?.onClick?.(undefined, cx);
    expect(cx.stop_propagation).toHaveBeenCalled();
    expect(toggleOrder).not.toHaveBeenCalled();
    expect(act).toHaveBeenCalledWith(
      'Rebase conflict-1',
      ['pr', 'rebase', 'conflict-1', '--json'],
      expect.any(Function),
      expect.any(Object),
    );

    const busy = createFacade({ busy: 'Running action' });
    const busyCard = asMock(
      renderKanbanCard(busy.facade, order, [], DARK_PALETTE),
    );
    findById(busyCard, 'card-rebase-conflict-1')?.onClick?.(
      undefined,
      createCx(),
    );
    expect(busy.act).not.toHaveBeenCalled();
  });

  it('rejects unsafe PR URLs on card, detail, and history rows', () => {
    const unsafeOrder: OrderItem = {
      slug: 'unsafe-1',
      status: 'delivered',
      prNumber: 12,
      prUrl: 'javascript:alert(1)',
    };
    const { facade } = createFacade({
      selectedSlug: 'unsafe-1',
      queue: { orders: [unsafeOrder], cells: [] },
    });
    const card = asMock(
      renderKanbanCard(facade, unsafeOrder, [], DARK_PALETTE),
    );
    expect(findById(card, 'card-open-pr-unsafe-1')).toBeUndefined();
    const detail = asMock(
      renderSelectedDetail(facade, unsafeOrder, DARK_PALETTE),
    );
    expect(findById(detail, 'open-pr-unsafe-1')).toBeUndefined();
    expect(findById(detail, 'pr-url-unsafe-1')).toBeUndefined();
    const unsafeHistoryOrder: OrderItem = {
      ...unsafeOrder,
      status: 'merged',
    };
    const historyFacade = createFacade({
      selectedSlug: 'unsafe-1',
      queue: { orders: [unsafeHistoryOrder], cells: [] },
    }).facade;
    const history = asMock(renderHistory(historyFacade, DARK_PALETTE));
    expect(collectText(history)).toContain('unsafe-1');
    expect(findById(history, 'history-open-pr-unsafe-1')).toBeUndefined();
    expect(findById(history, 'history-pr-url-unsafe-1')).toBeUndefined();
  });

  it('renders selected order detail with status badges, Open PR, conflict-only AI Rebase, and close actions', () => {
    const { facade, act, toggleOrder, openUrl } = createFacade({
      checksBySlug: {
        'ord-1': { slug: 'ord-1', state: 'failing' },
      },
      orderDetails: {
        'ord-1': {
          steps: [
            {
              stationId: 'build',
              status: 'done',
              attemptsUsed: 1,
              maxAttempts: 2,
            },
          ],
          waitingOn: { slug: 'dep-1', status: 'running' },
        },
      },
    });
    const order: OrderItem = {
      slug: 'ord-1',
      status: 'delivered',
      title: 'Order one',
      priority: 'high',
      isDraft: true,
      mergeable: 'conflicting',
      issueNumber: 3,
      issueUrl: 'https://github.com/xyashino/gemba/issues/3',
      prNumber: 42,
      prUrl: 'https://github.com/xyashino/gemba/pull/42',
      body: 'Order body',
    };
    const detail = asMock(renderSelectedDetail(facade, order, DARK_PALETTE));
    const text = collectText(detail);
    expect(text).toContain('ord-1');
    expect(text).toContain('draft');
    expect(text).toContain('conflicting');
    expect(text).toContain('CI: failing');
    expect(text).toContain('waiting on dep-1 (running)');
    expect(text).toContain('build');
    expect(text).toContain('done (1/2)');
    expect(text).toContain('Order body');
    expect(text).toContain('AI Rebase');
    expect(text).toContain('Open PR ↗');
    expect(text).not.toContain('Preview PR');

    const cx = createCx();
    findById(detail, 'open-pr-ord-1')?.onClick?.(undefined, cx);
    expect(openUrl).toHaveBeenCalledWith(order.prUrl);

    findById(detail, 'rebase-ord-1')?.onClick?.(undefined, cx);
    expect(act).toHaveBeenCalledWith(
      'Rebase ord-1',
      ['pr', 'rebase', 'ord-1', '--json'],
      expect.any(Function),
      expect.any(Object),
    );

    findById(detail, 'issue-url-ord-1')?.onClick?.(undefined, cx);
    expect(openUrl).toHaveBeenCalledWith(order.issueUrl);

    findById(detail, 'pr-url-ord-1')?.onClick?.(undefined, cx);
    expect(openUrl).toHaveBeenCalledWith(order.prUrl);

    findById(detail, 'detail-close-ord-1')?.onClick?.(undefined, cx);
    expect(toggleOrder).toHaveBeenCalledWith('ord-1', expect.any(Function));

    const cleanDetail = asMock(
      renderSelectedDetail(
        facade,
        { ...order, mergeable: 'mergeable' },
        DARK_PALETTE,
      ),
    );
    expect(findById(cleanDetail, 'rebase-ord-1')).toBeUndefined();
  });

  it('renders history row Open PR button for safe PR URL', () => {
    const order: OrderItem = {
      slug: 'hist-1',
      status: 'merged',
      prNumber: 77,
      prUrl: 'https://github.com/xyashino/gemba/pull/77',
    };
    const { facade, openUrl } = createFacade({
      selectedSlug: 'hist-1',
      queue: { orders: [order], cells: [] },
    });
    const history = asMock(renderHistory(facade, DARK_PALETTE));
    expect(collectText(history)).toContain('Open PR ↗');
    expect(collectText(history)).not.toContain('Preview PR');

    findById(history, 'history-open-pr-hist-1')?.onClick?.(
      undefined,
      createCx(),
    );
    expect(openUrl).toHaveBeenCalledWith(order.prUrl);
  });

  it('groups queue column orders by plan with progress, host badge, collapse toggle, and standalone items', () => {
    const orders: OrderItem[] = [
      { slug: 'p1-done', status: 'delivered', planId: 'plan-alpha' },
      { slug: 'p1-run', status: 'running', planId: 'plan-alpha' },
      { slug: 'solo', status: 'running', planId: null },
    ];
    const { facade, togglePlanCollapsed } = createFacade({
      currentHost: 'vps-eu',
      queue: { orders, cells: [] },
    });
    const col = asMock(
      renderKanbanColumn(
        facade,
        { id: 'running', label: 'Running' },
        [orders[1]!, orders[2]!],
        [],
        DARK_PALETTE,
      ),
    );
    const text = collectText(col);
    expect(text).toContain('plan-alpha');
    expect(text).toContain('1/2');
    expect(text).toContain('1 running');
    expect(text).toContain('host: vps-eu');
    expect(text).toContain('solo');
    expect(findById(col, 'plan-group-running-plan-alpha')).toBeDefined();
    expect(findById(col, 'order-solo')).toBeDefined();

    const cx = createCx();
    findById(col, 'plan-header-running-plan-alpha')?.onClick?.(undefined, cx);
    expect(togglePlanCollapsed).toHaveBeenCalledWith('running:plan-alpha');
  });

  it('groups awaiting issues by plan, enforces cross-host disabled state, and wires Import plan and two-click Unlock plan', () => {
    const otherHostIssues: InboxIssue[] = [
      {
        issueNumber: 1,
        issueUrl: null,
        slug: 'eu-done',
        state: 'known',
        planId: 'eu-plan',
        host: 'vps-eu',
      },
      {
        issueNumber: 2,
        issueUrl: null,
        slug: 'eu-open',
        state: 'ready',
        planId: 'eu-plan',
      },
    ];
    const { facade: otherFacade, act: otherAct } = createFacade({
      currentHost: 'local',
      inbox: { issues: otherHostIssues },
    });
    const blockedCol = asMock(
      renderAwaitingColumn(
        otherFacade,
        [otherHostIssues[1]!],
        [otherHostIssues[1]!],
        DARK_PALETTE,
      ),
    );
    const blockedText = collectText(blockedCol);
    expect(blockedText).toContain('eu-plan');
    expect(blockedText).toContain('1/2');
    expect(blockedText).toContain('host: vps-eu');
    expect(blockedText).toContain('Claimed by vps-eu');

    const cx = createCx();
    findById(blockedCol, 'awaiting-plan-import-eu-plan')?.onClick?.(
      undefined,
      cx,
    );
    expect(otherAct).not.toHaveBeenCalled();

    const {
      facade: ownerFacade,
      act: ownerAct,
      openMachinePicker: ownerOpenPicker,
    } = createFacade({
      currentHost: 'vps-eu',
      inbox: { issues: otherHostIssues },
    });
    const ownerCol = asMock(
      renderAwaitingColumn(
        ownerFacade,
        [otherHostIssues[1]!],
        [otherHostIssues[1]!],
        DARK_PALETTE,
      ),
    );
    findById(ownerCol, 'awaiting-plan-import-eu-plan')?.onClick?.(
      undefined,
      cx,
    );
    expect(ownerOpenPicker).toHaveBeenCalledWith(
      {
        kind: 'plan',
        planId: 'eu-plan',
        issues: [otherHostIssues[1]!],
      },
      expect.any(Function),
    );

    findById(ownerCol, 'awaiting-plan-unlock-eu-plan')?.onClick?.(
      undefined,
      cx,
    );
    expect(ownerAct).not.toHaveBeenCalled();
    const confirmCol = asMock(
      renderAwaitingColumn(
        ownerFacade,
        [otherHostIssues[1]!],
        [otherHostIssues[1]!],
        DARK_PALETTE,
      ),
    );
    expect(collectText(confirmCol)).toContain('Confirm unlock?');
    findById(confirmCol, 'awaiting-plan-unlock-eu-plan')?.onClick?.(
      undefined,
      cx,
    );
    expect(ownerAct).toHaveBeenCalledWith(
      'Unlock plan eu-plan',
      ['plan', 'unlock', 'eu-plan', '--json'],
      expect.any(Function),
      expect.any(Object),
    );
  });

  it('disables individual awaiting item import button when claimed by another host', () => {
    const issue: InboxIssue = {
      issueNumber: 21,
      issueUrl: null,
      slug: 'other-host-item',
      state: 'ready',
      host: 'genba:host:vps-eu',
    };
    const { facade, act } = createFacade({
      currentHost: 'local',
      inbox: { issues: [issue] },
    });
    const col = asMock(
      renderAwaitingColumn(facade, [issue], [issue], DARK_PALETTE),
    );
    const text = collectText(col);
    expect(text).toContain('Claimed by vps-eu');
    expect(text).toContain('vps-eu');
    findById(col, 'awaiting-add-21')?.onClick?.(undefined, createCx());
    expect(act).not.toHaveBeenCalled();
    expect(findById(col, 'awaiting-add-all')).toBeUndefined();
    findById(col, 'awaiting-close-21')?.onClick?.(undefined, createCx());
    expect(act).not.toHaveBeenCalled();
  });

  it('requires two clicks to close an awaiting issue from card or detail panel and clears selection on success', () => {
    const issue: InboxIssue = {
      issueNumber: 33,
      issueUrl: 'https://github.com/xyashino/gemba/issues/33',
      slug: 'obsolete-order',
      state: 'ready',
      line: 'standard',
    };
    const { facade, act, selectInboxIssue } = createFacade({
      selectedInboxIssue: 33,
    });
    const cx = createCx();

    const col = asMock(
      renderAwaitingColumn(facade, [issue], [issue], DARK_PALETTE),
    );
    expect(collectText(col)).toContain('Close issue');
    findById(col, 'awaiting-close-33')?.onClick?.(undefined, cx);
    expect(act).not.toHaveBeenCalled();
    expect(selectInboxIssue).not.toHaveBeenCalled();

    const armedCol = asMock(
      renderAwaitingColumn(facade, [issue], [issue], DARK_PALETTE),
    );
    expect(collectText(armedCol)).toContain('Confirm close?');
    findById(armedCol, 'awaiting-close-33')?.onClick?.(undefined, cx);
    expect(act).toHaveBeenCalledWith(
      'Close #33',
      ['order', 'close', '#33', '--json'],
      expect.any(Function),
      expect.objectContaining({
        formatNotice: expect.any(Function),
        onSuccess: expect.any(Function),
      }),
    );

    const onSuccess = act.mock.calls[0]?.[3]?.onSuccess;
    onSuccess?.('{"issueNumber":33,"closed":true}');
    expect(selectInboxIssue).toHaveBeenCalledWith(33);

    act.mockClear();
    selectInboxIssue.mockClear();
    const detail = asMock(
      renderSelectedInboxDetail(facade, issue, DARK_PALETTE),
    );
    expect(collectText(detail)).toContain('Close issue');
    expect(collectText(detail)).toContain('Close');
    findById(detail, 'awaiting-detail-close-issue-33')?.onClick?.(
      undefined,
      cx,
    );
    expect(act).not.toHaveBeenCalled();

    const armedDetail = asMock(
      renderSelectedInboxDetail(facade, issue, DARK_PALETTE),
    );
    expect(collectText(armedDetail)).toContain('Confirm close?');
    findById(armedDetail, 'awaiting-detail-close-issue-33')?.onClick?.(
      undefined,
      cx,
    );
    expect(act).toHaveBeenCalledWith(
      'Close #33',
      ['order', 'close', '#33', '--json'],
      expect.any(Function),
      expect.objectContaining({
        formatNotice: expect.any(Function),
        onSuccess: expect.any(Function),
      }),
    );

    act.mockClear();
    findById(armedDetail, 'awaiting-detail-close-33')?.onClick?.(undefined, cx);
    expect(act).not.toHaveBeenCalled();
    expect(selectInboxIssue).toHaveBeenCalledWith(33);
  });

  it('disables close issue button while busy', () => {
    const issue: InboxIssue = {
      issueNumber: 34,
      issueUrl: null,
      slug: 'busy-order',
      state: 'ready',
    };
    const { facade, act } = createFacade({ busy: 'Working' });
    const col = asMock(
      renderAwaitingColumn(facade, [issue], [issue], DARK_PALETTE),
    );
    findById(col, 'awaiting-close-34')?.onClick?.(undefined, createCx());
    expect(act).not.toHaveBeenCalled();

    const detail = asMock(
      renderSelectedInboxDetail(facade, issue, DARK_PALETTE),
    );
    findById(detail, 'awaiting-detail-close-issue-34')?.onClick?.(
      undefined,
      createCx(),
    );
    expect(act).not.toHaveBeenCalled();
  });

  it('shows host badge and unlock action on foreign-host cards and disables local cancel', () => {
    const foreignOrder: OrderItem = {
      slug: 'foreign-task',
      status: 'running',
      issueNumber: 71,
      host: 'vps-eu',
      isForeignIssue: true,
    };
    const { facade, act } = createFacade({ currentHost: 'vps-us' });
    const card = asMock(
      renderKanbanCard(facade, foreignOrder, [], DARK_PALETTE),
    );
    expect(collectText(card).join(' ')).toContain('vps-eu');

    const cx = createCx();
    findById(card, 'card-unlock-foreign-task')?.onClick?.(undefined, cx);
    expect(act).not.toHaveBeenCalled();

    const armedCard = asMock(
      renderKanbanCard(facade, foreignOrder, [], DARK_PALETTE),
    );
    findById(armedCard, 'card-unlock-foreign-task')?.onClick?.(undefined, cx);
    expect(act).toHaveBeenCalledWith(
      'Unlock #71',
      ['order', 'unlock', '71', '--json'],
      expect.any(Function),
      expect.objectContaining({ formatNotice: expect.any(Function) }),
    );

    act.mockClear();
    const detail = asMock(
      renderSelectedDetail(facade, foreignOrder, DARK_PALETTE),
    );
    findById(detail, 'cancel-foreign-task')?.onClick?.(undefined, cx);
    expect(act).not.toHaveBeenCalled();
  });

  it('renders external PR cards with Open PR link and without order-only actions', () => {
    const externalPr: OrderItem = {
      slug: 'pr-99',
      status: 'delivered',
      title: 'Community fix',
      prNumber: 99,
      prUrl: 'https://github.com/xyashino/gemba/pull/99',
      isDraft: true,
      mergeable: 'conflicting',
      isExternalPr: true,
    };
    const { facade, openUrl } = createFacade();
    const card = asMock(renderKanbanCard(facade, externalPr, [], DARK_PALETTE));
    const cardText = collectText(card).join(' ');
    expect(cardText).toContain('PR #99');
    expect(cardText).toContain('draft');
    expect(cardText).toContain('conflicting');
    expect(findById(card, 'card-rebase-pr-99')).toBeUndefined();
    findById(card, 'card-open-pr-pr-99')?.onClick?.(undefined, createCx());
    expect(openUrl).toHaveBeenCalledWith(externalPr.prUrl);

    const detail = asMock(
      renderSelectedDetail(facade, externalPr, DARK_PALETTE),
    );
    expect(findById(detail, 'open-pr-pr-99')).toBeDefined();
    expect(findById(detail, 'rebase-pr-99')).toBeUndefined();
    expect(findById(detail, 'cancel-pr-99')).toBeUndefined();
  });
});
