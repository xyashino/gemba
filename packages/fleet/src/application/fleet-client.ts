import type { SnapshotFull } from '@repo/contracts/factory.contract';
import type { resolveIncidentContract } from '@repo/contracts/incidents.contract';
import type { importOrdersContract } from '@repo/contracts/orders.contract';
import { ApiError, ApiUnreachableError } from '@repo/factory-client/errors';
import type { z } from 'zod';
import {
  buildFleetBoard,
  createEmptyFleetBoard,
  createEmptyRepoForgeState,
  createWorkerNodeState,
  resolveProjectRepoKey,
} from '../domain/fleet-state.ts';
import type {
  FleetState,
  RepoForgeState,
  StaleDeliveredOrder,
  WorkerNodeState,
} from '../domain/fleet-state.ts';
import type {
  ClaimIssueInput,
  ForgeCheckSummary,
  ForgeControlPort,
  ForgeRefreshOptions,
  RebaseOutcome,
  RebasePrInput,
  UnlockIssueInput,
} from '../ports/forge-control.port.ts';
import type {
  WorkerTarget,
  WorkerTransportPort,
} from '../ports/worker-transport.port.ts';

const DEFAULT_REFRESH_DEBOUNCE_MS = 150;
const DEFAULT_RECONNECT_BASE_MS = 500;
const DEFAULT_RECONNECT_MAX_MS = 10_000;
const MAX_RECONNECT_ATTEMPTS = 5;
const MAX_ACTIVITY_ENTRIES = 100;

export type ClosedPrOutcome = 'merged' | 'closed';

export type ImportOrderBody = z.input<typeof importOrdersContract.in.body>;

export type ResolveIncidentBody = z.input<
  typeof resolveIncidentContract.in.body
>;

export type PromoteIssueInput = ClaimIssueInput & {
  importBody: ImportOrderBody;
};

export type PromoteIssueResult =
  | {
      status: 'promoted';
      lockRef: string;
      imported: number;
      warnings: string[];
    }
  | {
      status: 'already_locked';
      lockRef: string;
    }
  | {
      status: 'import_failed';
      lockRef: string;
      error: string;
      unlocked: boolean;
      rollbackError: string | null;
    };

export type RefreshWorkerOptions = {
  force?: boolean;
};

export type FleetClientOptions = {
  transport: WorkerTransportPort;
  forge: ForgeControlPort;
  pollIntervalMs?: number;
  refreshDebounceMs?: number;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
  includeExternalPrs?: boolean;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => string;
  resolveClosedPrOutcome?: (
    stale: StaleDeliveredOrder,
  ) => Promise<ClosedPrOutcome>;
};

export type FleetClient = {
  getState(): FleetState;
  subscribe(listener: (state: FleetState) => void): () => void;
  syncWorkers(targets: readonly WorkerTarget[]): Promise<void>;
  connectWorker(target: WorkerTarget): Promise<void>;
  disconnectWorker(machineId: string): Promise<void>;
  refreshWorker(machineId: string, opts?: RefreshWorkerOptions): Promise<void>;
  refreshForge(repoKey?: string, opts?: ForgeRefreshOptions): Promise<void>;
  rebasePr(input: RebasePrInput): Promise<RebaseOutcome>;
  promoteIssue(
    input: PromoteIssueInput,
    targetMachineId: string,
  ): Promise<PromoteIssueResult>;
  unlockIssue(input: UnlockIssueInput): Promise<{ warnings: string[] }>;
  cancelOrder(machineId: string, slug: string): Promise<void>;
  scaleCells(machineId: string, count: number): Promise<void>;
  resolveIncident(
    machineId: string,
    id: string,
    body: ResolveIncidentBody,
  ): Promise<void>;
  dispose(): Promise<void>;
};

type WorkerRuntime = {
  target: WorkerTarget;
  streamAbort: AbortController | null;
  debounceTimer: ReturnType<typeof setTimeout> | null;
  refreshInFlight: Promise<void> | null;
  refreshQueued: boolean;
  reconnectAttempt: number;
  generation: number;
};

const errorMessageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const isUnauthorizedError = (error: unknown): boolean =>
  error instanceof ApiError && error.status === 401;

const isRecoverableStreamError = (error: unknown): boolean =>
  error instanceof ApiUnreachableError || isUnauthorizedError(error);

const defaultSleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });

const applySnapshotToWorker = (
  worker: WorkerNodeState,
  snapshot: SnapshotFull,
): WorkerNodeState => ({
  ...worker,
  host: snapshot.health.host,
  version: snapshot.health.version,
  projects: snapshot.projects,
  orders: snapshot.orders,
  incidents: snapshot.incidents,
  cells: snapshot.health.cells,
  desiredCells: snapshot.health.desired,
  crashLoop: snapshot.health.crashLoop,
  stats: snapshot.stats,
  lastEventSeq: snapshot.seq,
  error: null,
});

const toChecksBySlug = (
  summaries: readonly ForgeCheckSummary[],
): Readonly<Record<string, ForgeCheckSummary>> => {
  const map: Record<string, ForgeCheckSummary> = {};
  for (const summary of summaries) {
    map[summary.slug] = summary;
  }
  return map;
};

export const createFleetClient = (options: FleetClientOptions): FleetClient => {
  const refreshDebounceMs =
    options.refreshDebounceMs ?? DEFAULT_REFRESH_DEBOUNCE_MS;
  const reconnectBaseMs = options.reconnectBaseMs ?? DEFAULT_RECONNECT_BASE_MS;
  const reconnectMaxMs = options.reconnectMaxMs ?? DEFAULT_RECONNECT_MAX_MS;
  const includeExternalPrs = options.includeExternalPrs ?? false;
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? (() => new Date().toISOString());

  const runtimes = new Map<string, WorkerRuntime>();
  const listeners = new Set<(state: FleetState) => void>();
  let workers: Record<string, WorkerNodeState> = {};
  let forgeByRepo: Record<string, RepoForgeState> = {};
  let state: FleetState = {
    workers,
    forgeByRepo,
    board: createEmptyFleetBoard(),
  };
  let disposed = false;
  let pollTimer: ReturnType<typeof setInterval> | null = null;

  const emit = (): void => {
    const board = buildFleetBoard(workers, forgeByRepo, { includeExternalPrs });
    state = {
      workers: { ...workers },
      forgeByRepo: { ...forgeByRepo },
      board,
    };
    for (const listener of listeners) {
      listener(state);
    }
  };

  const updateWorker = (
    machineId: string,
    updater: (current: WorkerNodeState) => WorkerNodeState,
  ): void => {
    const current = workers[machineId];
    if (!current) return;
    workers = { ...workers, [machineId]: updater(current) };
    emit();
  };

  const clearRuntimeTimers = (runtime: WorkerRuntime): void => {
    if (runtime.debounceTimer !== null) {
      clearTimeout(runtime.debounceTimer);
      runtime.debounceTimer = null;
    }
    if (runtime.streamAbort !== null) {
      runtime.streamAbort.abort();
      runtime.streamAbort = null;
    }
  };

  const runRefreshLoop = async (
    machineId: string,
    runtime: WorkerRuntime,
    forceInitial: boolean,
  ): Promise<void> => {
    let force = forceInitial;
    do {
      runtime.refreshQueued = false;
      const client = options.transport.clientFor(machineId);
      if (!client || disposed || runtimes.get(machineId) !== runtime) {
        return;
      }
      const currentWorker = workers[machineId];
      const sinceSeq =
        force || !currentWorker ? undefined : currentWorker.lastEventSeq;
      force = false;
      try {
        const reply = await client.snapshot(
          sinceSeq !== undefined && sinceSeq > 0 ? { sinceSeq } : undefined,
        );
        if (disposed || runtimes.get(machineId) !== runtime) return;
        if (reply.unchanged) {
          updateWorker(machineId, (w) => ({
            ...w,
            lastEventSeq: reply.seq,
            error: null,
          }));
        } else {
          updateWorker(machineId, (w) => applySnapshotToWorker(w, reply));
        }
      } catch (error) {
        if (disposed || runtimes.get(machineId) !== runtime) return;
        updateWorker(machineId, (w) => ({
          ...w,
          error: errorMessageOf(error),
        }));
      }
    } while (
      runtime.refreshQueued &&
      !disposed &&
      runtimes.get(machineId) === runtime
    );
  };

  const refreshWorker = async (
    machineId: string,
    opts?: RefreshWorkerOptions,
  ): Promise<void> => {
    const runtime = runtimes.get(machineId);
    if (!runtime || disposed) return;
    if (runtime.refreshInFlight !== null) {
      runtime.refreshQueued = true;
      await runtime.refreshInFlight;
      return;
    }
    const promise = runRefreshLoop(
      machineId,
      runtime,
      opts?.force ?? false,
    ).finally(() => {
      if (runtime.refreshInFlight === promise) {
        runtime.refreshInFlight = null;
      }
    });
    runtime.refreshInFlight = promise;
    await promise;
  };

  const scheduleDebouncedRefresh = (machineId: string): void => {
    const runtime = runtimes.get(machineId);
    if (!runtime || disposed) return;
    if (runtime.debounceTimer !== null) {
      clearTimeout(runtime.debounceTimer);
    }
    runtime.debounceTimer = setTimeout(() => {
      runtime.debounceTimer = null;
      void refreshWorker(machineId);
    }, refreshDebounceMs);
  };

  const startEventStream = (
    machineId: string,
    runtime: WorkerRuntime,
  ): void => {
    if (disposed || runtimes.get(machineId) !== runtime) return;
    if (runtime.streamAbort !== null) {
      runtime.streamAbort.abort();
    }
    const controller = new AbortController();
    runtime.streamAbort = controller;
    const generation = runtime.generation;

    const run = async (): Promise<void> => {
      while (
        !disposed &&
        !controller.signal.aborted &&
        runtimes.get(machineId) === runtime &&
        runtime.generation === generation
      ) {
        const client = options.transport.clientFor(machineId);
        if (!client) return;
        const currentWorker = workers[machineId];
        try {
          const stream = client.events.stream(controller.signal, {
            since:
              currentWorker && currentWorker.lastEventSeq > 0
                ? currentWorker.lastEventSeq
                : undefined,
          });
          for await (const frame of stream) {
            if (controller.signal.aborted || disposed) return;
            updateWorker(machineId, (w) => {
              const activity = [...w.activity, frame.data].slice(
                -MAX_ACTIVITY_ENTRIES,
              );
              return {
                ...w,
                activity,
                lastEventSeq:
                  frame.seq !== undefined
                    ? Math.max(w.lastEventSeq, frame.seq)
                    : w.lastEventSeq,
              };
            });
            scheduleDebouncedRefresh(machineId);
          }
          return;
        } catch (error) {
          if (controller.signal.aborted || disposed) return;
          if (!isRecoverableStreamError(error)) {
            updateWorker(machineId, (w) => ({
              ...w,
              connection: { state: 'error', message: errorMessageOf(error) },
              error: errorMessageOf(error),
            }));
            return;
          }
          runtime.reconnectAttempt += 1;
          const message = errorMessageOf(error);
          if (runtime.reconnectAttempt > MAX_RECONNECT_ATTEMPTS) {
            updateWorker(machineId, (w) => ({
              ...w,
              connection: isUnauthorizedError(error)
                ? { state: 'needs_login', message }
                : { state: 'offline', message },
              error: message,
            }));
            return;
          }
          updateWorker(machineId, (w) => ({
            ...w,
            connection: {
              state: 'reconnecting',
              attempt: runtime.reconnectAttempt,
              message,
            },
            error: message,
          }));
          const delay = Math.min(
            reconnectBaseMs * 2 ** (runtime.reconnectAttempt - 1),
            reconnectMaxMs,
          );
          await sleep(delay, controller.signal);
          if (controller.signal.aborted || disposed) return;
          const reconnected = await options.transport.connect(runtime.target);
          if (controller.signal.aborted || disposed) return;
          if (reconnected.status === 'connected') {
            runtime.reconnectAttempt = 0;
            updateWorker(machineId, (w) => ({
              ...w,
              connection: { state: 'live' },
              error: null,
            }));
            await refreshWorker(machineId, { force: true });
          } else if (reconnected.status === 'no_daemon') {
            updateWorker(machineId, (w) => ({
              ...w,
              connection: { state: 'no_daemon' },
              error: null,
            }));
            return;
          }
        }
      }
    };

    void run();
  };

  const connectWorker = async (target: WorkerTarget): Promise<void> => {
    if (disposed) return;
    const existing = runtimes.get(target.machineId);
    if (existing) {
      clearRuntimeTimers(existing);
    }
    const runtime: WorkerRuntime = {
      target,
      streamAbort: null,
      debounceTimer: null,
      refreshInFlight: null,
      refreshQueued: false,
      reconnectAttempt: 0,
      generation: (existing?.generation ?? 0) + 1,
    };
    runtimes.set(target.machineId, runtime);
    workers = {
      ...workers,
      [target.machineId]: createWorkerNodeState(target, {
        state: 'connecting',
      }),
    };
    emit();

    const result = await options.transport.connect(target);
    if (disposed || runtimes.get(target.machineId) !== runtime) return;

    if (result.status === 'no_daemon') {
      updateWorker(target.machineId, (w) => ({
        ...w,
        connection: { state: 'no_daemon' },
        error: null,
      }));
      return;
    }
    if (result.status === 'error') {
      updateWorker(target.machineId, (w) => ({
        ...w,
        connection: { state: 'offline', message: result.message },
        error: result.message,
      }));
      return;
    }

    updateWorker(target.machineId, (w) => ({
      ...w,
      connection: { state: 'live' },
      lastEventSeq: result.eventSeq,
      error: null,
    }));
    await refreshWorker(target.machineId, { force: true });
    if (disposed || runtimes.get(target.machineId) !== runtime) return;
    startEventStream(target.machineId, runtime);
  };

  const disconnectWorker = async (machineId: string): Promise<void> => {
    const runtime = runtimes.get(machineId);
    if (runtime) {
      clearRuntimeTimers(runtime);
      runtimes.delete(machineId);
    }
    await options.transport.disconnect(machineId);
    if (workers[machineId]) {
      const next = { ...workers };
      delete next[machineId];
      workers = next;
      emit();
    }
  };

  const syncWorkers = async (
    targets: readonly WorkerTarget[],
  ): Promise<void> => {
    const targetIds = new Set(targets.map((target) => target.machineId));
    const removals = Object.keys(workers)
      .filter((id) => !targetIds.has(id))
      .map((id) => disconnectWorker(id));
    await Promise.allSettled(removals);
    const additions = targets
      .filter((target) => !runtimes.has(target.machineId))
      .map((target) => connectWorker(target));
    await Promise.allSettled(additions);
  };

  const knownRepoKeys = (): string[] => {
    const keys = new Set<string>(Object.keys(forgeByRepo));
    for (const worker of Object.values(workers)) {
      for (const project of worker.projects) {
        const key = resolveProjectRepoKey(project);
        if (key !== null) keys.add(key);
      }
    }
    return Array.from(keys);
  };

  const propagateStaleDelivered = async (): Promise<void> => {
    const stale = state.board.staleDelivered;
    if (stale.length === 0) return;

    const grouped = new Map<
      string,
      { machineId: string; projectId: string; entries: StaleDeliveredOrder[] }
    >();
    for (const entry of stale) {
      const key = `${entry.machineId}::${entry.projectId}`;
      let group = grouped.get(key);
      if (!group) {
        group = {
          machineId: entry.machineId,
          projectId: entry.projectId,
          entries: [],
        };
        grouped.set(key, group);
      }
      group.entries.push(entry);
    }

    await Promise.allSettled(
      Array.from(grouped.values()).map(async (group) => {
        const client = options.transport.clientFor(group.machineId);
        if (!client) return;
        const updates = await Promise.all(
          group.entries.map(async (entry) => ({
            slug: entry.slug,
            outcome: options.resolveClosedPrOutcome
              ? await options.resolveClosedPrOutcome(entry)
              : ('merged' as const),
          })),
        );
        await client.orders.syncPrs({
          projectId: group.projectId,
          updates,
        });
      }),
    );
  };

  const refreshRepoForge = async (
    repoKey: string,
    opts?: ForgeRefreshOptions,
  ): Promise<void> => {
    const previous = forgeByRepo[repoKey] ?? createEmptyRepoForgeState(repoKey);
    const [inboxResult, openPrsResult, checksResult] = await Promise.allSettled(
      [
        options.forge.listInbox(repoKey, opts),
        options.forge.listOpenPrs(repoKey, opts),
        options.forge.getChecks(repoKey, opts),
      ],
    );
    if (disposed) return;

    const errors: string[] = [];
    let inbox = previous.inbox;
    let openPrs = previous.openPrs;
    let openPrsLoaded = previous.openPrsLoaded;
    let checksBySlug = previous.checksBySlug;

    if (inboxResult.status === 'fulfilled') {
      inbox = inboxResult.value;
    } else {
      errors.push(errorMessageOf(inboxResult.reason));
    }

    if (openPrsResult.status === 'fulfilled') {
      openPrs = openPrsResult.value;
      openPrsLoaded = true;
    } else {
      errors.push(errorMessageOf(openPrsResult.reason));
    }

    if (checksResult.status === 'fulfilled') {
      checksBySlug = toChecksBySlug(checksResult.value);
    } else {
      errors.push(errorMessageOf(checksResult.reason));
    }

    forgeByRepo = {
      ...forgeByRepo,
      [repoKey]: {
        repoKey,
        inbox,
        openPrs,
        openPrsLoaded,
        checksBySlug,
        lastSyncedAt: errors.length === 0 ? now() : previous.lastSyncedAt,
        error: errors.length > 0 ? errors.join('; ') : null,
      },
    };
  };

  const refreshForge = async (
    repoKey?: string,
    opts?: ForgeRefreshOptions,
  ): Promise<void> => {
    if (disposed) return;
    const targets = repoKey !== undefined ? [repoKey] : knownRepoKeys();
    if (targets.length === 0) return;
    await Promise.allSettled(targets.map((key) => refreshRepoForge(key, opts)));
    if (disposed) return;
    emit();
    await propagateStaleDelivered();
  };

  const rebasePr = async (input: RebasePrInput): Promise<RebaseOutcome> => {
    const outcome = await options.forge.rebasePr(input);
    await refreshForge(input.repoKey, { forceRefresh: true });
    return outcome;
  };

  const promoteIssue = async (
    input: PromoteIssueInput,
    targetMachineId: string,
  ): Promise<PromoteIssueResult> => {
    const claim = await options.forge.claimAndLabel({
      repoKey: input.repoKey,
      issueNumber: input.issueNumber,
      host: input.host,
      planId: input.planId,
      lockRef: input.lockRef,
    });
    if (claim.status === 'already_locked') {
      return {
        status: 'already_locked',
        lockRef: claim.lockRef,
      };
    }

    const client = options.transport.clientFor(targetMachineId);
    let importError: string;
    if (!client) {
      importError = `worker ${targetMachineId} is not connected`;
    } else {
      try {
        const result = await client.orders.import(input.importBody);
        await Promise.allSettled([
          refreshWorker(targetMachineId, { force: true }),
          refreshForge(input.repoKey, { forceRefresh: true }),
        ]);
        return {
          status: 'promoted',
          lockRef: input.lockRef,
          imported: result.imported,
          warnings: claim.warnings,
        };
      } catch (error) {
        importError = errorMessageOf(error);
      }
    }

    try {
      await options.forge.unlockClaim({
        repoKey: input.repoKey,
        issueNumber: input.issueNumber,
        lockRef: input.lockRef,
      });
      return {
        status: 'import_failed',
        lockRef: input.lockRef,
        error: importError,
        unlocked: true,
        rollbackError: null,
      };
    } catch (rollbackError) {
      return {
        status: 'import_failed',
        lockRef: input.lockRef,
        error: importError,
        unlocked: false,
        rollbackError: errorMessageOf(rollbackError),
      };
    }
  };

  const unlockIssue = async (
    input: UnlockIssueInput,
  ): Promise<{ warnings: string[] }> => {
    const result = await options.forge.unlockClaim(input);
    await refreshForge(input.repoKey, { forceRefresh: true });
    return result;
  };

  const cancelOrder = async (
    machineId: string,
    slug: string,
  ): Promise<void> => {
    const client = options.transport.clientFor(machineId);
    if (!client) {
      throw new Error(`worker ${machineId} is not connected`);
    }
    await client.orders.cancel(slug);
    await refreshWorker(machineId, { force: true });
  };

  const scaleCells = async (
    machineId: string,
    count: number,
  ): Promise<void> => {
    const client = options.transport.clientFor(machineId);
    if (!client) {
      throw new Error(`worker ${machineId} is not connected`);
    }
    await client.cells.scale({ count });
    await refreshWorker(machineId, { force: true });
  };

  const resolveIncident = async (
    machineId: string,
    id: string,
    body: ResolveIncidentBody,
  ): Promise<void> => {
    const client = options.transport.clientFor(machineId);
    if (!client) {
      throw new Error(`worker ${machineId} is not connected`);
    }
    await client.incidents.resolve(id, body);
    await refreshWorker(machineId, { force: true });
  };

  const dispose = async (): Promise<void> => {
    if (disposed) return;
    disposed = true;
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    const ids = Array.from(runtimes.keys());
    for (const runtime of runtimes.values()) {
      clearRuntimeTimers(runtime);
    }
    runtimes.clear();
    await Promise.allSettled(ids.map((id) => options.transport.disconnect(id)));
    listeners.clear();
  };

  if (options.pollIntervalMs !== undefined && options.pollIntervalMs > 0) {
    pollTimer = setInterval(() => {
      void refreshForge();
    }, options.pollIntervalMs);
  }

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    syncWorkers,
    connectWorker,
    disconnectWorker,
    refreshWorker,
    refreshForge,
    rebasePr,
    promoteIssue,
    unlockIssue,
    cancelOrder,
    scaleCells,
    resolveIncident,
    dispose,
  };
};
