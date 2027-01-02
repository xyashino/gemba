import { describe, expect, it } from 'vitest';
import {
  buildFleetBoard,
  createEmptyRepoForgeState,
  createWorkerNodeState,
  filterFleetBoard,
} from '../domain/fleet-state.ts';
import type {
  RepoForgeState,
  WorkerNodeState,
  WorkerOrder,
  WorkerProject,
} from '../domain/fleet-state.ts';

const REPO_A = 'github.com/org/alpha';
const REPO_B = 'github.com/org/beta';

const makeProject = (id: string, remoteUrl: string): WorkerProject => ({
  id,
  name: id,
  adapter: 'git-forge',
  rootPath: `/repos/${id}`,
  maxCells: 1,
  configJson: { remoteUrl },
  createdAt: '2027-01-01T00:00:00Z',
  updatedAt: '2027-01-01T00:00:00Z',
});

const makeOrder = (
  slug: string,
  projectId: string,
  overrides?: Partial<WorkerOrder>,
): WorkerOrder => ({
  id: slug,
  projectId,
  slug,
  title: slug,
  body: '',
  line: 'build',
  type: 'feat',
  priority: 'medium',
  status: 'queued',
  parentSlug: null,
  planId: null,
  externalRef: null,
  inputJson: null,
  artifactJson: null,
  issueNumber: null,
  issueUrl: null,
  prUrl: null,
  prNumber: null,
  prOutcome: null,
  resetWorkspace: false,
  createdAt: '2027-01-01T00:00:00Z',
  updatedAt: '2027-01-01T00:00:00Z',
  startedAt: null,
  deliveredAt: null,
  mergedAt: null,
  runOptions: null,
  ...overrides,
});

const makeWorker = (
  machineId: string,
  host: string,
  projects: readonly WorkerProject[],
  orders: readonly WorkerOrder[],
): WorkerNodeState => ({
  ...createWorkerNodeState(
    {
      machineId,
      kind: machineId === 'local' ? 'local' : 'vps',
      label: machineId.toUpperCase(),
      machine: machineId,
      cwd: null,
    },
    { state: 'live' },
  ),
  host,
  projects,
  orders,
});

describe('fleet-state', () => {
  it('deduplicates same order across workers preferring the claimed host then status rank', () => {
    const local = makeWorker(
      'local',
      'dev-box',
      [makeProject('p1', 'https://github.com/org/alpha.git')],
      [
        makeOrder('feat-login', 'p1', {
          status: 'running',
          issueNumber: 10,
          updatedAt: '2027-01-01T02:00:00Z',
        }),
      ],
    );
    const vps = makeWorker(
      'vps-1',
      'vps-alpha',
      [makeProject('p2', 'git@github.com:Org/Alpha.git')],
      [
        makeOrder('feat-login', 'p2', {
          status: 'queued',
          issueNumber: 10,
          updatedAt: '2027-01-01T01:00:00Z',
        }),
      ],
    );
    const forgeByRepo: Record<string, RepoForgeState> = {
      [REPO_A]: {
        ...createEmptyRepoForgeState(REPO_A),
        inbox: [
          {
            repoKey: REPO_A,
            issueNumber: 10,
            issueUrl: 'https://github.com/org/alpha/issues/10',
            slug: 'feat-login',
            state: 'open',
            host: 'vps-alpha',
            status: 'queued',
          },
        ],
      },
    };

    const board = buildFleetBoard({ local, 'vps-1': vps }, forgeByRepo);

    expect(board.columns.running).toHaveLength(0);
    expect(board.columns.queued).toHaveLength(1);
    expect(board.columns.queued[0]?.machineId).toBe('vps-1');
    expect(board.columns.queued[0]?.canonicalKey).toBe(`${REPO_A}#issue:10`);
  });

  it('keeps same PR number distinct across different repositories', () => {
    const vps = makeWorker(
      'vps-1',
      'vps-alpha',
      [
        makeProject('pa', 'https://github.com/org/alpha.git'),
        makeProject('pb', 'https://github.com/org/beta.git'),
      ],
      [],
    );
    const forgeByRepo: Record<string, RepoForgeState> = {
      [REPO_A]: {
        ...createEmptyRepoForgeState(REPO_A),
        openPrsLoaded: true,
        openPrs: [
          {
            repoKey: REPO_A,
            number: 7,
            url: 'https://github.com/org/alpha/pull/7',
            title: 'Alpha PR',
            state: 'open',
            isDraft: false,
            mergeable: 'mergeable',
            headBranch: 'feat/alpha',
            baseBranch: 'main',
            updatedAt: '2027-01-01T00:00:00Z',
            orderSlug: 'alpha-order',
            orderStatus: 'delivered',
          },
        ],
      },
      [REPO_B]: {
        ...createEmptyRepoForgeState(REPO_B),
        openPrsLoaded: true,
        openPrs: [
          {
            repoKey: REPO_B,
            number: 7,
            url: 'https://github.com/org/beta/pull/7',
            title: 'Beta PR',
            state: 'open',
            isDraft: false,
            mergeable: 'mergeable',
            headBranch: 'feat/beta',
            baseBranch: 'main',
            updatedAt: '2027-01-01T00:00:00Z',
            orderSlug: 'beta-order',
            orderStatus: 'delivered',
          },
        ],
      },
    };

    const board = buildFleetBoard({ 'vps-1': vps }, forgeByRepo);

    expect(board.columns.delivered).toHaveLength(2);
    expect(board.columns.delivered.map((item) => item.canonicalKey)).toEqual([
      `${REPO_A}#pr:7`,
      `${REPO_B}#pr:7`,
    ]);
  });

  it('evicts stale delivered orders when openPrs is loaded and hides external PRs by default', () => {
    const vps = makeWorker(
      'vps-1',
      'vps-alpha',
      [makeProject('pa', 'https://github.com/org/alpha.git')],
      [
        makeOrder('stale-order', 'pa', {
          status: 'delivered',
          prNumber: 99,
          prUrl: 'https://github.com/org/alpha/pull/99',
          prOutcome: 'open',
        }),
        makeOrder('live-order', 'pa', {
          status: 'delivered',
          prNumber: 12,
          prUrl: 'https://github.com/org/alpha/pull/12',
          prOutcome: 'open',
        }),
      ],
    );
    const forgeByRepo: Record<string, RepoForgeState> = {
      [REPO_A]: {
        ...createEmptyRepoForgeState(REPO_A),
        openPrsLoaded: true,
        openPrs: [
          {
            repoKey: REPO_A,
            number: 12,
            url: 'https://github.com/org/alpha/pull/12',
            title: 'Live Genba PR',
            state: 'open',
            isDraft: false,
            mergeable: 'mergeable',
            headBranch: 'feat/live',
            baseBranch: 'main',
            updatedAt: '2027-01-01T00:00:00Z',
            orderSlug: 'live-order',
            orderStatus: 'delivered',
          },
          {
            repoKey: REPO_A,
            number: 13,
            url: 'https://github.com/org/alpha/pull/13',
            title: 'External PR',
            state: 'open',
            isDraft: false,
            mergeable: 'mergeable',
            headBranch: 'chore/ext',
            baseBranch: 'main',
            updatedAt: '2027-01-01T00:00:00Z',
            orderSlug: null,
            orderStatus: null,
          },
        ],
      },
    };

    const defaultBoard = buildFleetBoard({ 'vps-1': vps }, forgeByRepo);
    const withExternal = buildFleetBoard({ 'vps-1': vps }, forgeByRepo, {
      includeExternalPrs: true,
    });

    expect(defaultBoard.columns.delivered.map((i) => i.prNumber)).toEqual([12]);
    expect(defaultBoard.staleDelivered).toEqual([
      {
        machineId: 'vps-1',
        projectId: 'pa',
        slug: 'stale-order',
        prNumber: 99,
        repoKey: REPO_A,
      },
    ]);
    expect(withExternal.columns.delivered.map((i) => i.prNumber)).toEqual([
      12, 13,
    ]);
  });

  it('falls back to worker delivered orders when openPrs is not loaded yet', () => {
    const vps = makeWorker(
      'vps-1',
      'vps-alpha',
      [makeProject('pa', 'https://github.com/org/alpha.git')],
      [
        makeOrder('offline-delivered', 'pa', {
          status: 'delivered',
          prNumber: 55,
          prOutcome: 'open',
        }),
        makeOrder('already-merged', 'pa', {
          status: 'delivered',
          prNumber: 56,
          prOutcome: 'merged',
        }),
      ],
    );

    const board = buildFleetBoard(
      { 'vps-1': vps },
      { [REPO_A]: createEmptyRepoForgeState(REPO_A) },
    );

    expect(board.columns.delivered.map((item) => item.slug)).toEqual([
      'offline-delivered',
    ]);
    expect(board.staleDelivered).toHaveLength(0);
  });

  it('filters awaiting, columns, and history consistently by machineId and repoKey', () => {
    const local = makeWorker(
      'local',
      'dev-box',
      [makeProject('pa', 'https://github.com/org/alpha.git')],
      [
        makeOrder('local-q', 'pa', { status: 'queued' }),
        makeOrder('local-m', 'pa', { status: 'merged' }),
      ],
    );
    const vps = makeWorker(
      'vps-1',
      'vps-alpha',
      [makeProject('pb', 'https://github.com/org/beta.git')],
      [
        makeOrder('vps-r', 'pb', { status: 'running' }),
        makeOrder('vps-d', 'pb', {
          status: 'delivered',
          prNumber: 21,
          prOutcome: 'open',
        }),
      ],
    );
    const forgeByRepo: Record<string, RepoForgeState> = {
      [REPO_A]: {
        ...createEmptyRepoForgeState(REPO_A),
        inbox: [
          {
            repoKey: REPO_A,
            issueNumber: 1,
            issueUrl: 'https://github.com/org/alpha/issues/1',
            slug: 'await-a',
            state: 'open',
            status: 'awaiting',
          },
        ],
      },
      [REPO_B]: {
        ...createEmptyRepoForgeState(REPO_B),
        openPrsLoaded: true,
        openPrs: [
          {
            repoKey: REPO_B,
            number: 21,
            url: 'https://github.com/org/beta/pull/21',
            title: 'VPS PR',
            state: 'open',
            isDraft: false,
            mergeable: 'mergeable',
            headBranch: 'feat/vps',
            baseBranch: 'main',
            updatedAt: '2027-01-01T00:00:00Z',
            orderSlug: 'vps-d',
            orderStatus: 'delivered',
          },
        ],
      },
    };
    const board = buildFleetBoard({ local, 'vps-1': vps }, forgeByRepo);

    const byRepo = filterFleetBoard(board, {
      machineId: 'all',
      repoKey: REPO_A,
    });
    const byMachine = filterFleetBoard(board, {
      machineId: 'vps-1',
      repoKey: 'all',
    });

    expect(byRepo.awaiting.map((i) => i.slug)).toEqual(['await-a']);
    expect(byRepo.columns.queued.map((i) => i.slug)).toEqual(['local-q']);
    expect(byRepo.columns.running).toHaveLength(0);
    expect(byRepo.columns.delivered).toHaveLength(0);
    expect(byRepo.history.map((i) => i.slug)).toEqual(['local-m']);

    expect(byMachine.awaiting).toHaveLength(0);
    expect(byMachine.columns.queued).toHaveLength(0);
    expect(byMachine.columns.running.map((i) => i.slug)).toEqual(['vps-r']);
    expect(byMachine.columns.delivered.map((i) => i.slug)).toEqual(['vps-d']);
    expect(byMachine.history).toHaveLength(0);
  });
});
