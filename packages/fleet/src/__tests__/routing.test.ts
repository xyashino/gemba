import { describe, expect, it } from 'vitest';
import {
  createEmptyFleetState,
  createWorkerNodeState,
} from '../domain/fleet-state.ts';
import type { WorkerOrder, WorkerProject } from '../domain/fleet-state.ts';
import {
  FleetRoutingError,
  routeForgeAction,
  routeWorkerAction,
} from '../domain/routing.ts';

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
  status: 'running',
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

describe('routing', () => {
  it('always routes forge actions to the local forge plane', () => {
    expect(routeForgeAction()).toEqual({ plane: 'local_forge' });
  });

  it('resolves a live worker by machineId, slug, or repoKey', () => {
    const state = createEmptyFleetState();
    const vps = createWorkerNodeState(
      {
        machineId: 'vps-1',
        kind: 'vps',
        label: 'VPS 1',
        machine: 'vps-1',
        cwd: null,
      },
      { state: 'live' },
    );
    state.workers['vps-1'] = {
      ...vps,
      projects: [makeProject('p1', 'https://github.com/org/app.git')],
      orders: [makeOrder('ship-it', 'p1')],
    };

    expect(routeWorkerAction(state, { machineId: 'vps-1' })).toEqual({
      plane: 'worker',
      machineId: 'vps-1',
    });
    expect(
      routeWorkerAction(state, {
        repoKey: 'github.com/org/app',
        slug: 'ship-it',
      }),
    ).toEqual({ plane: 'worker', machineId: 'vps-1' });
    expect(routeWorkerAction(state, { repoKey: 'github.com/org/app' })).toEqual(
      { plane: 'worker', machineId: 'vps-1' },
    );
  });

  it('throws FleetRoutingError when worker is missing, disconnected, or ambiguous', () => {
    const state = createEmptyFleetState();
    const offline = createWorkerNodeState(
      {
        machineId: 'vps-off',
        kind: 'vps',
        label: 'Offline',
        machine: 'vps-off',
        cwd: null,
      },
      { state: 'offline' },
    );
    state.workers['vps-off'] = {
      ...offline,
      projects: [makeProject('p1', 'https://github.com/org/app.git')],
    };

    expect(() => routeWorkerAction(state, { machineId: 'missing' })).toThrow(
      FleetRoutingError,
    );
    expect(() => routeWorkerAction(state, { machineId: 'vps-off' })).toThrow(
      FleetRoutingError,
    );
    expect(() =>
      routeWorkerAction(state, { repoKey: 'github.com/org/app' }),
    ).toThrow(FleetRoutingError);

    const vpsA = createWorkerNodeState(
      { machineId: 'a', kind: 'vps', label: 'A', machine: 'a', cwd: null },
      { state: 'live' },
    );
    const vpsB = createWorkerNodeState(
      { machineId: 'b', kind: 'vps', label: 'B', machine: 'b', cwd: null },
      { state: 'live' },
    );
    state.workers.a = {
      ...vpsA,
      projects: [makeProject('p1', 'https://github.com/org/shared.git')],
    };
    state.workers.b = {
      ...vpsB,
      projects: [makeProject('p1', 'https://github.com/org/shared.git')],
    };
    expect(() =>
      routeWorkerAction(state, { repoKey: 'github.com/org/shared' }),
    ).toThrow(FleetRoutingError);
  });
});
