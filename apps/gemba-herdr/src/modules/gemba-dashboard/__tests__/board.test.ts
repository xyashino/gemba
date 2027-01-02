import { describe, expect, it } from 'vitest';
import {
  availableRepoFilters,
  awaitingInboxIssues,
  buildBoardColumns,
  filterBoardOrders,
  filterHistoryOrders,
  hasOpenPr,
  partitionOrdersForBoard,
  queuedAwaitingLabel,
} from '../domain/board.ts';
import type {
  InboxIssue,
  MachineSession,
  OpenPrItem,
  OrderItem,
} from '../domain/models.ts';
import { createEmptyMachineSession } from '../domain/models.ts';

const order = (
  slug: string,
  status: string,
  extra: Partial<OrderItem> = {},
): OrderItem => ({ slug, status, ...extra });

describe('board domain', () => {
  it('partitions active orders into kanban columns and finished orders into history newest-first', () => {
    const orders: OrderItem[] = [
      order('q-1', 'queued'),
      order('m-1', 'merged'),
      order('r-1', 'running'),
      order('b-1', 'blocked'),
      order('c-1', 'closed'),
      order('d-1', 'delivered', { prNumber: 42, prOutcome: 'open' }),
      order('x-1', 'cancelled'),
      order('q-2', 'queued'),
      order('m-2', 'merged'),
    ];

    const result = partitionOrdersForBoard(orders);

    expect(result.activeCount).toBe(5);
    expect(result.columns.queued.map((o) => o.slug)).toEqual(['q-2', 'q-1']);
    expect(result.columns.running.map((o) => o.slug)).toEqual(['r-1']);
    expect(result.columns.blocked.map((o) => o.slug)).toEqual(['b-1']);
    expect(result.columns.delivered.map((o) => o.slug)).toEqual(['d-1']);
    expect(result.history.map((o) => o.slug)).toEqual([
      'm-2',
      'x-1',
      'c-1',
      'm-1',
    ]);
  });

  it('ignores unknown statuses when partitioning orders', () => {
    const result = partitionOrdersForBoard([
      order('q-1', 'queued'),
      order('u-1', 'unknown'),
    ]);

    expect(result.activeCount).toBe(1);
    expect(result.columns.queued.map((o) => o.slug)).toEqual(['q-1']);
    expect(result.history).toEqual([]);
  });

  it('filters history orders by status without mutating input', () => {
    const history: OrderItem[] = [
      order('m-2', 'merged'),
      order('x-1', 'cancelled'),
      order('c-1', 'closed'),
      order('m-1', 'merged'),
    ];

    const all = filterHistoryOrders(history, 'all');
    expect(all.map((o) => o.slug)).toEqual(['m-2', 'x-1', 'c-1', 'm-1']);
    expect(all).not.toBe(history);
    expect(filterHistoryOrders(history, 'merged').map((o) => o.slug)).toEqual([
      'm-2',
      'm-1',
    ]);
    expect(filterHistoryOrders(history, 'closed').map((o) => o.slug)).toEqual([
      'c-1',
    ]);
    expect(
      filterHistoryOrders(history, 'cancelled').map((o) => o.slug),
    ).toEqual(['x-1']);
  });

  it('keeps only delivered orders with open PRs in Delivered and moves others to history', () => {
    const orders: OrderItem[] = [
      order('d-local', 'delivered', { prNumber: null, prOutcome: null }),
      order('d-merged', 'delivered', { prNumber: 10, prOutcome: 'merged' }),
      order('d-closed', 'delivered', { prNumber: 11, prOutcome: 'closed' }),
      order('d-open', 'delivered', { prNumber: 12, prOutcome: 'open' }),
      order('d-legacy-open', 'delivered', { prNumber: 13 }),
      order('q-1', 'queued'),
      order('m-1', 'merged'),
    ];

    const result = partitionOrdersForBoard(orders);

    expect(hasOpenPr(orders[0]!)).toBe(false);
    expect(hasOpenPr(orders[1]!)).toBe(false);
    expect(hasOpenPr(orders[2]!)).toBe(false);
    expect(hasOpenPr(orders[3]!)).toBe(true);
    expect(hasOpenPr(orders[4]!)).toBe(true);
    expect(result.activeCount).toBe(3);
    expect(result.columns.delivered.map((o) => o.slug)).toEqual([
      'd-legacy-open',
      'd-open',
    ]);
    expect(result.columns.queued.map((o) => o.slug)).toEqual(['q-1']);
    expect(result.history.map((o) => o.slug)).toEqual([
      'm-1',
      'd-closed',
      'd-merged',
      'd-local',
    ]);
    expect(
      filterHistoryOrders(result.history, 'delivered').map((o) => o.slug),
    ).toEqual(['d-closed', 'd-merged', 'd-local']);
  });

  it('filters out known inbox issues and sorts awaiting issues', () => {
    const issues: InboxIssue[] = [
      {
        issueNumber: 1,
        issueUrl: 'https://github.com/xyashino/gemba/issues/1',
        slug: 'done',
        state: 'known',
      },
      {
        issueNumber: 2,
        issueUrl: 'https://github.com/xyashino/gemba/issues/2',
        slug: 'bad',
        state: 'invalid',
        error: 'bad',
      },
      {
        issueNumber: 3,
        issueUrl: 'https://github.com/xyashino/gemba/issues/3',
        slug: 'later',
        state: 'updated',
      },
      {
        issueNumber: 4,
        issueUrl: 'https://github.com/xyashino/gemba/issues/4',
        slug: 'next',
        state: 'ready',
      },
    ];

    expect(awaitingInboxIssues(issues).map((i) => i.slug)).toEqual([
      'next',
      'later',
      'bad',
    ]);
  });

  it('formats queued awaiting badge based on parent wait and idle cells', () => {
    expect(
      queuedAwaitingLabel(
        { waitingOn: { slug: 'parent-order', status: 'running' } },
        [{ cellId: 'cell-1', state: 'idle' }],
      ),
    ).toBe('waiting on parent-order (running)');
    expect(
      queuedAwaitingLabel({}, [{ cellId: 'cell-1', state: 'working' }]),
    ).toBe('awaiting cell');
    expect(queuedAwaitingLabel({}, [])).toBe('awaiting cell');
    expect(queuedAwaitingLabel({}, [{ cellId: 'cell-1', state: 'idle' }])).toBe(
      'awaiting',
    );
  });

  it('places issues by GitHub status label, overlays local telemetry, and preserves issue-less local orders', () => {
    const inboxIssues: InboxIssue[] = [
      {
        issueNumber: 10,
        issueUrl: 'https://github.com/xyashino/gemba/issues/10',
        slug: 'awaiting-item',
        state: 'ready',
        status: null,
      },
      {
        issueNumber: 11,
        issueUrl: 'https://github.com/xyashino/gemba/issues/11',
        slug: 'local-queued',
        state: 'known',
        status: 'queued',
        host: 'host-a',
        planId: 'plan-1',
      },
      {
        issueNumber: 12,
        issueUrl: 'https://github.com/xyashino/gemba/issues/12',
        slug: 'foreign-running',
        state: 'known',
        status: 'running',
        host: 'host-b',
        planId: 'plan-2',
      },
      {
        issueNumber: 13,
        issueUrl: 'https://github.com/xyashino/gemba/issues/13',
        slug: 'foreign-blocked',
        state: 'known',
        status: 'blocked',
        host: 'host-b',
      },
      {
        issueNumber: 14,
        issueUrl: 'https://github.com/xyashino/gemba/issues/14',
        slug: 'delivered-issue',
        state: 'known',
        status: 'delivered',
        host: 'host-a',
        planId: 'plan-1',
      },
    ];
    const localOrders: OrderItem[] = [
      order('local-queued', 'queued', {
        issueNumber: 11,
        waitingOn: { slug: 'dep-order', status: 'running' },
        host: 'host-a',
      }),
      order('memory-consolidate', 'running', { issueNumber: null }),
      order('foreign-running', 'running', {
        issueNumber: 12,
        waitingOn: { slug: 'should-not-overlay', status: 'running' },
      }),
      order('done-merged', 'merged'),
    ];
    const openPrs: OpenPrItem[] = [
      {
        number: 42,
        url: 'https://github.com/xyashino/gemba/pull/42',
        title: 'Delivered PR',
        state: 'open',
        isDraft: false,
        mergeable: 'mergeable',
        headBranch: 'feat/delivered',
        baseBranch: 'main',
        updatedAt: '2026-12-31T00:00:00Z',
        orderSlug: 'delivered-issue',
        orderStatus: 'delivered',
      },
      {
        number: 55,
        url: 'https://github.com/xyashino/gemba/pull/55',
        title: 'Human PR',
        state: 'open',
        isDraft: true,
        mergeable: 'unknown',
        headBranch: 'patch-1',
        baseBranch: 'main',
        updatedAt: '2026-12-31T01:00:00Z',
        orderSlug: null,
        orderStatus: null,
      },
    ];

    const awaiting = awaitingInboxIssues(inboxIssues);
    expect(awaiting.map((i) => i.slug)).toEqual(['awaiting-item']);

    const board = buildBoardColumns({
      inboxIssues,
      localOrders,
      openPrs,
      currentHost: 'host-a',
    });

    expect(board.columns.queued).toHaveLength(1);
    expect(board.columns.queued[0]).toMatchObject({
      slug: 'local-queued',
      waitingOn: { slug: 'dep-order', status: 'running' },
      planId: 'plan-1',
      isForeignIssue: false,
    });
    expect(board.columns.running.map((o) => o.slug)).toEqual([
      'foreign-running',
      'memory-consolidate',
    ]);
    expect(board.columns.running[0]).toMatchObject({
      slug: 'foreign-running',
      host: 'host-b',
      planId: 'plan-2',
      isForeignIssue: true,
      waitingOn: null,
    });
    expect(board.columns.blocked[0]).toMatchObject({
      slug: 'foreign-blocked',
      host: 'host-b',
      isForeignIssue: true,
    });
    expect(board.columns.delivered.map((o) => o.slug)).toEqual([
      'delivered-issue',
      'pr-55',
    ]);
    expect(board.columns.delivered[0]).toMatchObject({
      prNumber: 42,
      issueNumber: 14,
      planId: 'plan-1',
      host: 'host-a',
      isExternalPr: false,
    });
    expect(board.columns.delivered[1]).toMatchObject({
      prNumber: 55,
      isExternalPr: true,
      isDraft: true,
    });
    expect(board.activeCount).toBe(6);
    expect(board.history.map((o) => o.slug)).toEqual(['done-merged']);
  });

  it('keeps local delivered open PR fallback when missing from openPrs list', () => {
    const board = buildBoardColumns({
      inboxIssues: [],
      localOrders: [
        order('local-delivered', 'delivered', {
          prNumber: 88,
          prOutcome: 'open',
        }),
      ],
      openPrs: [],
      currentHost: 'host-a',
    });

    expect(board.columns.delivered.map((o) => o.slug)).toEqual([
      'local-delivered',
    ]);
  });

  it('merges orders across connected machines, filters by machine and repo, and treats connected hosts as non-foreign', () => {
    const localSession: MachineSession = {
      ...createEmptyMachineSession({ machine: null, cwd: '/repo' }),
      host: 'host-local',
      projects: [
        {
          id: 'p-local',
          name: 'gemba',
          adapter: 'git-forge',
          rootPath: '/repo',
          maxCells: 1,
        },
      ],
    };
    const vpsSession: MachineSession = {
      ...createEmptyMachineSession({ machine: 'vps-1', cwd: '/srv/app' }),
      host: 'host-vps-1',
      projects: [
        {
          id: 'p-vps',
          name: 'billing',
          adapter: 'git-forge',
          rootPath: '/srv/app',
          maxCells: 2,
        },
      ],
    };
    const orders: OrderItem[] = [
      order('local-order', 'running', {
        issueNumber: 101,
        host: 'host-local',
        machineId: 'local',
        machineLabel: 'This computer',
        projectId: 'p-local',
        projectName: 'gemba',
      }),
      order('vps-order', 'queued', {
        issueNumber: 202,
        host: 'host-vps-1',
        machineId: 'vps-1',
        machineLabel: 'vps-1',
        projectId: 'p-vps',
        projectName: 'billing',
      }),
    ];
    const inboxIssues: InboxIssue[] = [
      {
        issueNumber: 101,
        issueUrl: null,
        slug: 'local-order',
        state: 'known',
        status: 'running',
        host: 'host-local',
      },
      {
        issueNumber: 202,
        issueUrl: null,
        slug: 'vps-order',
        state: 'known',
        status: 'queued',
        host: 'host-vps-1',
      },
    ];

    expect(availableRepoFilters(orders, [localSession, vpsSession])).toEqual([
      'billing',
      'gemba',
    ]);
    expect(
      filterBoardOrders(orders, 'vps-1', 'all').map((o) => o.slug),
    ).toEqual(['vps-order']);
    expect(
      filterBoardOrders(orders, 'all', 'gemba').map((o) => o.slug),
    ).toEqual(['local-order']);
    expect(filterBoardOrders(orders, 'local', 'billing')).toEqual([]);

    const board = buildBoardColumns({
      inboxIssues,
      localOrders: orders,
      openPrs: [],
      currentHost: 'host-local',
      knownHosts: ['host-local', 'host-vps-1'],
    });
    expect(board.columns.queued[0]).toMatchObject({
      slug: 'vps-order',
      machineId: 'vps-1',
      machineLabel: 'vps-1',
      projectName: 'billing',
      isForeignIssue: false,
    });
    expect(board.columns.running[0]).toMatchObject({
      slug: 'local-order',
      machineId: 'local',
      projectName: 'gemba',
      isForeignIssue: false,
    });
  });

  it('hides unused __default__ placeholder projects from repo filters and keeps them when owning orders', () => {
    const localSession: MachineSession = {
      ...createEmptyMachineSession({ machine: null, cwd: '/repo' }),
      projects: [
        {
          id: 'default',
          name: 'default',
          adapter: 'git-forge',
          rootPath: '__default__',
          maxCells: 1,
        },
        {
          id: 'proj-07608ffe',
          name: 'genba',
          adapter: 'git-forge',
          rootPath: '/repo',
          maxCells: 2,
        },
      ],
    };

    expect(availableRepoFilters([], [localSession])).toEqual(['genba']);
    expect(
      availableRepoFilters(
        [
          order('legacy-order', 'queued', {
            machineId: 'local',
            projectId: 'default',
            projectName: null,
          }),
        ],
        [localSession],
      ),
    ).toEqual(['default', 'genba']);
  });

  it('deduplicates repo chips by normalized remote URL across machines and resolves projectId to repo name', () => {
    const localSession: MachineSession = {
      ...createEmptyMachineSession({ machine: null, cwd: '/repo' }),
      projects: [
        {
          id: 'proj-07608ffe',
          name: 'genba',
          adapter: 'git-forge',
          rootPath: '/repo',
          maxCells: 1,
          remoteUrl: 'git@github.com:xyashino/gemba.git',
        },
      ],
    };
    const vpsSession: MachineSession = {
      ...createEmptyMachineSession({ machine: 'genba_1', cwd: '/srv/genba' }),
      projects: [
        {
          id: 'proj-vps-99',
          name: 'gemba-vps',
          adapter: 'git-forge',
          rootPath: '/srv/genba',
          maxCells: 2,
          remoteUrl: 'https://github.com/Xyashino/Gemba/',
        },
      ],
    };
    const orders: OrderItem[] = [
      order('local-task', 'running', {
        machineId: 'local',
        projectId: 'proj-07608ffe',
        projectName: null,
      }),
      order('vps-task', 'queued', {
        machineId: 'genba_1',
        projectId: 'proj-vps-99',
        projectName: 'gemba-vps',
      }),
    ];

    expect(availableRepoFilters(orders, [localSession, vpsSession])).toEqual([
      'genba',
    ]);
    expect(
      filterBoardOrders(orders, 'all', 'genba', [localSession, vpsSession]).map(
        (o) => o.slug,
      ),
    ).toEqual(['local-task', 'vps-task']);
  });
});
