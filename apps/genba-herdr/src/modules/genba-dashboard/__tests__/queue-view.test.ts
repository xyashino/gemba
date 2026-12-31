import { describe, expect, it, vi } from 'vitest';
import type { ElementBuilder } from 'gpui-kit';

type MockKeyEvent = {
  key: string;
};

type MockNode = {
  nodeId?: string;
  items: unknown[];
  onClick?: (event: unknown, cx: MockCx) => void;
  onKeyDown?: (event: MockKeyEvent, cx: MockCx) => void;
  trackedFocus?: unknown;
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
      if (prop === 'on_key_down') {
        return (handler: (event: MockKeyEvent, cx: MockCx) => void) => {
          target.onKeyDown = handler;
          return proxy;
        };
      }
      if (prop === 'track_focus') {
        return (handle: unknown) => {
          target.trackedFocus = handle;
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
import { renderAwaitingColumn } from '../presentation/queue/awaiting-column.ts';
import { renderSelectedInboxDetail } from '../presentation/queue/inbox-detail.ts';
import { renderKanbanColumn } from '../presentation/queue/kanban-column.ts';
import { renderKanbanCard } from '../presentation/queue/order-card.ts';
import { renderSelectedDetail } from '../presentation/queue/order-detail.ts';
import {
  renderQueue,
  resolveSelectedQueueItem,
} from '../presentation/queue-view.ts';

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
  const facade: DashboardFacade = {
    state,
    isLoading: false,
    pendingRefresh: false,
    usesTunnel: false,
    isPaused: false,
    target: () => ({ machine: null, cwd: '/repo' }),
    refresh: async () => {},
    connect: async () => {},
    disconnect: async () => {},
    pause: async () => {},
    resume: async () => {},
    selectTarget: async () => {},
    toggleTargetPicker: () => {},
    closeTargetPicker: () => {},
    loadOrderDetail: async () => {},
    act,
    pullRepo: async () => {},
    openUrl,
    selectTab: () => {},
    selectFilter: () => {},
    selectActivityFilter: () => {},
    selectPage: () => {},
    selectHistoryFilter: () => {},
    selectHistoryPage: () => {},
    selectStatsRange: async () => {},
    toggleOrder,
    togglePlanCollapsed,
    selectInboxIssue,
    armConfirm,
    openNewOrder: () => {},
    closeNewOrder: () => {},
    setNewOrderField: () => {},
    setNewOrderLine: () => {},
    setNewOrderPriority: () => {},
    setNewOrderParent: () => {},
    handleModalKey: () => 'ignored',
    pasteIntoModal: () => {},
    submitNewOrder: async () => {},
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
    act,
    toggleOrder,
    togglePlanCollapsed,
    armConfirm,
    selectInboxIssue,
    openUrl,
  };
};

const asMock = (el: ElementBuilder): MockNode | undefined =>
  isMockNode(el) ? el : undefined;

describe('queue presentation helpers', () => {
  it('renders awaiting column empty state and importable issue actions', () => {
    const { facade, act, selectInboxIssue, openUrl } = createFacade();
    const empty = asMock(renderAwaitingColumn(facade, [], [], DARK_PALETTE));
    expect(collectText(empty)).toContain('No awaiting issues.');

    const issue: InboxIssue = {
      issueNumber: 12,
      issueUrl: 'https://github.com/xyashino/genba/issues/12',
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
    expect(text).toContain('Add');

    const cx = createCx();
    findById(col, 'awaiting-12')?.onClick?.(undefined, cx);
    expect(selectInboxIssue).toHaveBeenCalledWith(12);

    findById(col, 'awaiting-issue-12')?.onClick?.(undefined, cx);
    expect(openUrl).toHaveBeenCalledWith(issue.issueUrl);

    findById(col, 'awaiting-add-12')?.onClick?.(undefined, cx);
    expect(act).toHaveBeenCalledWith(
      'Add #12',
      ['order', 'import', '#12', '--json'],
      expect.any(Function),
      expect.any(Object),
    );
  });

  it('renders selected inbox detail with sync action for updated issues and close action', () => {
    const { facade, act, selectInboxIssue, openUrl } = createFacade();
    const issue: InboxIssue = {
      issueNumber: 7,
      issueUrl: 'https://github.com/xyashino/genba/issues/7',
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
    expect(act).toHaveBeenCalledWith(
      'Sync #7',
      ['order', 'import', '#7', '--json'],
      expect.any(Function),
      expect.any(Object),
    );

    findById(view, 'awaiting-detail-issue-7')?.onClick?.(undefined, cx);
    expect(openUrl).toHaveBeenCalledWith(issue.issueUrl);

    findById(view, 'awaiting-detail-close-7')?.onClick?.(undefined, cx);
    expect(selectInboxIssue).toHaveBeenCalledWith(7);
  });

  it('renders kanban column empty state and populated card count', () => {
    const { facade } = createFacade();
    const onOpenPrPreview = vi.fn();
    const empty = asMock(
      renderKanbanColumn(
        facade,
        { id: 'queued', label: 'Queued' },
        [],
        [],
        DARK_PALETTE,
        onOpenPrPreview,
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
        onOpenPrPreview,
      ),
    );
    expect(collectText(populated)).toContain('Running');
    expect(collectText(populated)).toContain('1');
    expect(collectText(populated)).toContain('alpha');
  });

  it('renders kanban card metadata, CI badge, awaiting label, and preview action', () => {
    const { facade, toggleOrder, openUrl } = createFacade({
      checksBySlug: {
        'delivered-1': { slug: 'delivered-1', state: 'passing' },
      },
    });
    const onOpenPrPreview = vi.fn();
    const order: OrderItem = {
      slug: 'delivered-1',
      status: 'delivered',
      title: 'Ship dashboard slim',
      line: 'standard',
      issueNumber: 55,
      issueUrl: 'https://github.com/xyashino/genba/issues/55',
      prNumber: 99,
      prUrl: 'https://github.com/xyashino/genba/pull/99',
    };
    const card = asMock(
      renderKanbanCard(facade, order, [], DARK_PALETTE, onOpenPrPreview),
    );
    const text = collectText(card);
    expect(text).toContain('delivered-1');
    expect(text).toContain('Ship dashboard slim');
    expect(text).toContain('CI: passing');
    expect(text).toContain('Preview PR');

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

    findById(card, 'card-preview-pr-delivered-1')?.onClick?.(undefined, cx);
    expect(onOpenPrPreview).toHaveBeenCalledWith(order, cx);
  });

  it('renders selected order detail with steps, preview, rebase, and close actions', () => {
    const { facade, act, toggleOrder, openUrl } = createFacade({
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
    const onOpenPrPreview = vi.fn();
    const order: OrderItem = {
      slug: 'ord-1',
      status: 'delivered',
      title: 'Order one',
      priority: 'high',
      issueNumber: 3,
      issueUrl: 'https://github.com/xyashino/genba/issues/3',
      prNumber: 42,
      prUrl: 'https://github.com/xyashino/genba/pull/42',
      body: 'Order body',
    };
    const detail = asMock(
      renderSelectedDetail(facade, order, DARK_PALETTE, onOpenPrPreview),
    );
    const text = collectText(detail);
    expect(text).toContain('ord-1');
    expect(text).toContain('waiting on dep-1 (running)');
    expect(text).toContain('build');
    expect(text).toContain('done (1/2)');
    expect(text).toContain('Order body');
    expect(text).toContain('Rebase');
    expect(text).toContain('Preview PR');

    const cx = createCx();
    findById(detail, 'preview-pr-ord-1')?.onClick?.(undefined, cx);
    expect(onOpenPrPreview).toHaveBeenCalledWith(order, cx);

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
        vi.fn(),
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

    const { facade: ownerFacade, act: ownerAct } = createFacade({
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
    expect(ownerAct).toHaveBeenCalledWith(
      'Import plan eu-plan',
      ['plan', 'import', 'eu-plan', '--json'],
      expect.any(Function),
      expect.any(Object),
    );

    findById(ownerCol, 'awaiting-plan-unlock-eu-plan')?.onClick?.(
      undefined,
      cx,
    );
    expect(ownerAct).toHaveBeenCalledTimes(1);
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
  });

  it('omits inline detail panels from renderQueue when an order or issue is selected', () => {
    const order: OrderItem = {
      slug: 'ord-modal',
      status: 'running',
      title: 'Modal order',
      body: 'Hidden from inline queue',
    };
    const issue: InboxIssue = {
      issueNumber: 9,
      issueUrl: null,
      slug: 'issue-modal',
      state: 'ready',
      body: 'Hidden issue body',
    };
    const { facade } = createFacade({
      tab: 'queue',
      selectedSlug: 'ord-modal',
      selectedInboxIssue: 9,
      queue: { orders: [order], cells: [] },
      inbox: { issues: [issue] },
    });
    const view = asMock(renderQueue(facade, DARK_PALETTE, vi.fn()));
    expect(findById(view, 'order-detail-overlay-ord-modal')).toBeUndefined();
    expect(findById(view, 'inbox-detail-overlay-9')).toBeUndefined();
    expect(collectText(view)).not.toContain('Hidden from inline queue');
    expect(collectText(view)).not.toContain('Hidden issue body');
  });

  it('resolves selected queue items only on the queue tab and clears when items disappear', () => {
    const order: OrderItem = { slug: 'ord-1', status: 'queued' };
    const issue: InboxIssue = {
      issueNumber: 15,
      issueUrl: null,
      slug: 'iss-15',
      state: 'ready',
    };
    const { state } = createFacade({
      tab: 'queue',
      selectedSlug: 'ord-1',
      queue: { orders: [order], cells: [] },
      inbox: { issues: [issue] },
    });

    expect(resolveSelectedQueueItem(state)).toEqual({
      selectedOrder: order,
      selectedInboxIssue: null,
    });

    state.tab = 'history';
    expect(resolveSelectedQueueItem(state)).toEqual({
      selectedOrder: null,
      selectedInboxIssue: null,
    });

    state.tab = 'queue';
    state.selectedSlug = null;
    state.selectedInboxIssue = 15;
    expect(resolveSelectedQueueItem(state)).toEqual({
      selectedOrder: null,
      selectedInboxIssue: issue,
    });

    state.inbox = { issues: [] };
    expect(resolveSelectedQueueItem(state)).toEqual({
      selectedOrder: null,
      selectedInboxIssue: null,
    });

    state.selectedSlug = 'missing-order';
    state.queue = { orders: [], cells: [] };
    expect(resolveSelectedQueueItem(state)).toEqual({
      selectedOrder: null,
      selectedInboxIssue: null,
    });
  });

  it('dismisses order detail modal via backdrop click, Escape key, and stops inner click propagation', () => {
    const { facade, toggleOrder } = createFacade();
    const order: OrderItem = {
      slug: 'ord-dismiss',
      status: 'running',
      title: 'Dismiss me',
    };
    const focus = { focus: vi.fn() };
    const overlay = asMock(
      renderSelectedDetail(
        facade,
        order,
        DARK_PALETTE,
        vi.fn(),
        focus as never,
      ),
    );
    expect(overlay?.nodeId).toBe('order-detail-overlay-ord-dismiss');
    expect(overlay?.trackedFocus).toBe(focus);

    const dialog = findById(overlay, 'order-detail-modal-ord-dismiss');
    expect(dialog).toBeDefined();
    const innerCx = createCx();
    dialog?.onClick?.(undefined, innerCx);
    expect(innerCx.stop_propagation).toHaveBeenCalledOnce();
    expect(toggleOrder).not.toHaveBeenCalled();

    const backdropCx = createCx();
    overlay?.onClick?.(undefined, backdropCx);
    expect(toggleOrder).toHaveBeenCalledWith(
      'ord-dismiss',
      expect.any(Function),
    );

    toggleOrder.mockClear();
    const otherKeyCx = createCx();
    overlay?.onKeyDown?.({ key: 'enter' }, otherKeyCx);
    expect(otherKeyCx.stop_propagation).not.toHaveBeenCalled();
    expect(toggleOrder).not.toHaveBeenCalled();

    const escCx = createCx();
    overlay?.onKeyDown?.({ key: 'escape' }, escCx);
    expect(escCx.stop_propagation).toHaveBeenCalledOnce();
    expect(toggleOrder).toHaveBeenCalledWith(
      'ord-dismiss',
      expect.any(Function),
    );
  });

  it('dismisses inbox detail modal via backdrop click, Escape key, and stops inner click propagation', () => {
    const { facade, selectInboxIssue } = createFacade();
    const issue: InboxIssue = {
      issueNumber: 33,
      issueUrl: null,
      slug: 'iss-dismiss',
      state: 'ready',
    };
    const focus = { focus: vi.fn() };
    const overlay = asMock(
      renderSelectedInboxDetail(facade, issue, DARK_PALETTE, focus as never),
    );
    expect(overlay?.nodeId).toBe('inbox-detail-overlay-33');
    expect(overlay?.trackedFocus).toBe(focus);

    const dialog = findById(overlay, 'inbox-detail-modal-33');
    expect(dialog).toBeDefined();
    const innerCx = createCx();
    dialog?.onClick?.(undefined, innerCx);
    expect(innerCx.stop_propagation).toHaveBeenCalledOnce();
    expect(selectInboxIssue).not.toHaveBeenCalled();

    const backdropCx = createCx();
    overlay?.onClick?.(undefined, backdropCx);
    expect(selectInboxIssue).toHaveBeenCalledWith(33);

    selectInboxIssue.mockClear();
    const otherKeyCx = createCx();
    overlay?.onKeyDown?.({ key: 'space' }, otherKeyCx);
    expect(otherKeyCx.stop_propagation).not.toHaveBeenCalled();
    expect(selectInboxIssue).not.toHaveBeenCalled();

    const escCx = createCx();
    overlay?.onKeyDown?.({ key: 'escape' }, escCx);
    expect(escCx.stop_propagation).toHaveBeenCalledOnce();
    expect(selectInboxIssue).toHaveBeenCalledWith(33);
  });

  it('invokes onOpenDetail when clicking a kanban card or awaiting issue card', () => {
    const { facade, toggleOrder, selectInboxIssue } = createFacade();
    const onOpenDetail = vi.fn();
    const order: OrderItem = { slug: 'card-focus', status: 'queued' };
    const issue: InboxIssue = {
      issueNumber: 44,
      issueUrl: null,
      slug: 'await-focus',
      state: 'ready',
    };
    const card = asMock(
      renderKanbanCard(facade, order, [], DARK_PALETTE, vi.fn(), onOpenDetail),
    );
    const awaiting = asMock(
      renderAwaitingColumn(
        facade,
        [issue],
        [issue],
        DARK_PALETTE,
        onOpenDetail,
      ),
    );
    const cx = createCx();
    findById(card, 'order-card-focus')?.onClick?.(undefined, cx);
    expect(onOpenDetail).toHaveBeenCalledWith(cx);
    expect(toggleOrder).toHaveBeenCalledWith(
      'card-focus',
      expect.any(Function),
    );

    onOpenDetail.mockClear();
    findById(awaiting, 'awaiting-44')?.onClick?.(undefined, cx);
    expect(onOpenDetail).toHaveBeenCalledWith(cx);
    expect(selectInboxIssue).toHaveBeenCalledWith(44);
  });
});
