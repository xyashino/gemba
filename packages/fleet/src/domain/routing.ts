import type { FleetState } from './fleet-state.ts';
import { resolveProjectRepoKey } from './fleet-state.ts';

export type ForgeActionRoute = {
  plane: 'local_forge';
};

export type WorkerActionRoute = {
  plane: 'worker';
  machineId: string;
};

export type WorkerRouteTarget = {
  machineId?: string;
  repoKey?: string;
  slug?: string;
};

export class FleetRoutingError extends Error {
  readonly code: 'worker_not_found' | 'worker_disconnected' | 'ambiguous_route';

  constructor(
    code: 'worker_not_found' | 'worker_disconnected' | 'ambiguous_route',
    message: string,
  ) {
    super(message);
    this.name = 'FleetRoutingError';
    this.code = code;
  }
}

const isWorkerConnected = (state: FleetState, machineId: string): boolean => {
  const worker = state.workers[machineId];
  return worker !== undefined && worker.connection.state === 'live';
};

const workerHasRepo = (
  state: FleetState,
  machineId: string,
  repoKey: string,
): boolean => {
  const worker = state.workers[machineId];
  if (!worker) return false;
  return worker.projects.some(
    (project) => resolveProjectRepoKey(project) === repoKey,
  );
};

export const routeForgeAction = (): ForgeActionRoute => ({
  plane: 'local_forge',
});

export const routeWorkerAction = (
  state: FleetState,
  target: WorkerRouteTarget,
): WorkerActionRoute => {
  if (target.machineId !== undefined) {
    const worker = state.workers[target.machineId];
    if (!worker) {
      throw new FleetRoutingError(
        'worker_not_found',
        `worker ${target.machineId} not found`,
      );
    }
    if (worker.connection.state !== 'live') {
      throw new FleetRoutingError(
        'worker_disconnected',
        `worker ${target.machineId} is ${worker.connection.state}`,
      );
    }
    return { plane: 'worker', machineId: target.machineId };
  }

  const connectedIds = Object.keys(state.workers).filter((id) =>
    isWorkerConnected(state, id),
  );

  if (target.slug !== undefined) {
    const matching = connectedIds.filter((id) => {
      const worker = state.workers[id];
      if (!worker) return false;
      return worker.orders.some((order) => {
        if (order.slug !== target.slug) return false;
        if (target.repoKey === undefined) return true;
        const project = worker.projects.find((p) => p.id === order.projectId);
        return (
          project !== undefined &&
          resolveProjectRepoKey(project) === target.repoKey
        );
      });
    });
    if (matching.length === 1 && matching[0] !== undefined) {
      return { plane: 'worker', machineId: matching[0] };
    }
    if (matching.length > 1) {
      throw new FleetRoutingError(
        'ambiguous_route',
        `multiple live workers own order ${target.slug}`,
      );
    }
  }

  if (target.repoKey !== undefined) {
    const matching = connectedIds.filter((id) =>
      workerHasRepo(state, id, target.repoKey!),
    );
    if (matching.length === 1 && matching[0] !== undefined) {
      return { plane: 'worker', machineId: matching[0] };
    }
    if (matching.length > 1) {
      throw new FleetRoutingError(
        'ambiguous_route',
        `multiple live workers register repo ${target.repoKey}`,
      );
    }
    const anyWithRepo = Object.keys(state.workers).some((id) =>
      workerHasRepo(state, id, target.repoKey!),
    );
    if (anyWithRepo) {
      throw new FleetRoutingError(
        'worker_disconnected',
        `no live worker available for repo ${target.repoKey}`,
      );
    }
  }

  throw new FleetRoutingError(
    'worker_not_found',
    'no matching connected worker found',
  );
};
