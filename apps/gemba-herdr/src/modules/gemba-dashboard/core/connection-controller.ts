import type { SharedMachineEntry } from '../../../shared/domain/gemba-machine.ts';
import {
  ACTIVITY_LIMIT,
  RECONNECT_BACKOFF_MS,
  RECONNECT_MAX_ATTEMPTS,
} from '../configuration/constraints.ts';
import {
  evaluateMachineGate,
  transitionConnection,
} from '../domain/connection-fsm.ts';
import { applyLiveEvents } from '../domain/events.ts';
import {
  LOCAL_MACHINE_ID,
  machineIdOf,
  type DashboardTarget,
  type MachineId,
  type MachineSession,
} from '../domain/models.ts';
import type { GembaClient } from '../integration/gemba-client.ts';
import { errorOutputOf, parseSnapshot } from '../integration/mappers.ts';
import type { DashboardRepository } from '../integration/repository.ts';
import {
  refreshDashboard,
  type RefreshOptions,
  type RefreshRuntime,
} from './actions/refresh.ts';
import {
  ensureMachineSession,
  projectMachineToState,
  type DashboardStore,
} from './store.ts';
import {
  applySnapshotBody,
  gateErrorMessage,
  handleTunnelEvents,
  sleepWithAbort,
} from './tunnel-events.ts';
import type { TunnelConnectOutcome } from './tunnel-reconnect.ts';

export type ConnectionControllerOptions = {
  client?: GembaClient;
  getMachines?: () => readonly SharedMachineEntry[];
  reconnectBackoffMs?: number;
  maxReconnectAttempts?: number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  markPendingRefresh: () => void;
  refreshRuntime: RefreshRuntime;
  currentTarget: () => DashboardTarget;
};

export type ConnectionController = {
  readonly usesTunnel: boolean;
  readonly isPaused: boolean;
  abortStream: () => void;
  resetForTargetSwitch: () => Promise<void>;
  connect: (notify: () => void) => Promise<void>;
  connectMachine: (
    target: DashboardTarget,
    notify: () => void,
  ) => Promise<void>;
  disconnect: (notify?: () => void) => Promise<void>;
  disconnectMachine: (
    machineId: MachineId,
    notify?: () => void,
  ) => Promise<void>;
  pause: (notify?: () => void) => Promise<void>;
  resume: (notify: () => void) => Promise<void>;
  refresh: (notify: () => void, opts?: RefreshOptions) => Promise<void>;
  refreshMachine: (
    machineId: MachineId,
    notify: () => void,
    opts?: RefreshOptions,
  ) => Promise<void>;
  syncTargets: (
    targets: readonly DashboardTarget[],
    notify: () => void,
  ) => Promise<void>;
};

type MachineRuntime = {
  id: MachineId;
  target: DashboardTarget;
  streamAbort: AbortController | null;
  reconnectAbort: AbortController | null;
  reconnectAttempts: number;
  reconnecting: boolean;
  paused: boolean;
};

const defaultGetMachines = (): readonly SharedMachineEntry[] => [];

const seedSessionHost = (
  session: MachineSession,
  machines: readonly SharedMachineEntry[],
): void => {
  if (session.host !== null || !session.name) return;
  const entry = machines.find((m) => m.name === session.name);
  if (entry?.host) {
    session.host = entry.host;
  }
};

const applySnapshotToSession = (
  session: MachineSession,
  body: string,
  paused: boolean,
): boolean => {
  const parsed = parseSnapshot(body);
  if (!parsed) return false;
  session.lastEventSeq = Math.max(session.lastEventSeq ?? 0, parsed.seq);
  if (!parsed.unchanged) {
    session.version = parsed.version ?? null;
    session.host = parsed.host ?? session.host;
    if (parsed.projects) session.projects = parsed.projects;
    session.orders = parsed.queue.orders ?? [];
    session.cells = parsed.queue.cells ?? [];
    session.desiredCells = parsed.queue.desired ?? 0;
    session.incidents = parsed.incidents ?? [];
    session.stats = parsed.stats ?? null;
    session.activity = parsed.activity ?? [];
  }
  session.error = null;
  session.connection = transitionConnection(session.connection, {
    type: 'connected',
    seq: session.lastEventSeq,
    activity: paused ? 'paused' : 'streaming',
  });
  return true;
};

export const createConnectionController = (
  store: DashboardStore,
  repo: DashboardRepository,
  opts: ConnectionControllerOptions,
): ConnectionController => {
  const getMachines = opts.getMachines ?? defaultGetMachines;
  const client = opts.client ?? null;
  const reconnectBackoffMs = opts.reconnectBackoffMs ?? RECONNECT_BACKOFF_MS;
  const maxReconnectAttempts =
    opts.maxReconnectAttempts ?? RECONNECT_MAX_ATTEMPTS;
  const sleep = opts.sleep ?? sleepWithAbort;

  const runtimes = new Map<MachineId, MachineRuntime>();
  let globalPaused = false;

  const activeMachineId = (): MachineId =>
    machineIdOf(opts.currentTarget().machine);

  const isActive = (machineId: MachineId): boolean =>
    activeMachineId() === machineId;

  const getRuntime = (target: DashboardTarget): MachineRuntime => {
    const id = machineIdOf(target.machine);
    const existing = runtimes.get(id);
    if (existing) {
      if (target.cwd && existing.target.cwd !== target.cwd) {
        existing.target = { ...existing.target, cwd: target.cwd };
      }
      return existing;
    }
    const created: MachineRuntime = {
      id,
      target: { machine: target.machine ?? null, cwd: target.cwd ?? null },
      streamAbort: null,
      reconnectAbort: null,
      reconnectAttempts: 0,
      reconnecting: false,
      paused: globalPaused,
    };
    runtimes.set(id, created);
    return created;
  };

  const abortRuntimeStream = (runtime: MachineRuntime): void => {
    if (runtime.streamAbort) {
      runtime.streamAbort.abort();
      runtime.streamAbort = null;
    }
  };

  const abortRuntimeWait = (runtime: MachineRuntime): void => {
    if (runtime.reconnectAbort) {
      runtime.reconnectAbort.abort();
      runtime.reconnectAbort = null;
    }
  };

  const abortRuntimeAll = (runtime: MachineRuntime): void => {
    abortRuntimeStream(runtime);
    abortRuntimeWait(runtime);
  };

  const syncActiveProjection = (machineId: MachineId): void => {
    if (isActive(machineId)) {
      projectMachineToState(store, machineId);
    }
  };

  const applyMachineGate = (
    runtime: MachineRuntime,
    session: MachineSession,
    notify: () => void,
  ): boolean => {
    const blocked = evaluateMachineGate(runtime.target.machine, getMachines());
    if (!blocked) return true;
    abortRuntimeAll(runtime);
    session.connection = blocked;
    session.error = gateErrorMessage(blocked);
    syncActiveProjection(runtime.id);
    notify();
    return false;
  };

  const refreshFull = (notify: () => void): Promise<void> =>
    refreshDashboard(
      store,
      repo,
      notify,
      { forceChecks: true, forceSnapshot: true },
      opts.refreshRuntime,
    );

  const refreshMachine = async (
    machineId: MachineId,
    notify: () => void,
    refreshOpts?: RefreshOptions,
  ): Promise<void> => {
    const session = store.state.machines[machineId];
    if (!session) return;
    const runtime = getRuntime(session.target);
    if (!applyMachineGate(runtime, session, notify)) return;

    if (isActive(machineId) && !refreshOpts?.forceSnapshot && !client) {
      await refreshDashboard(
        store,
        repo,
        notify,
        refreshOpts,
        opts.refreshRuntime,
      );
      return;
    }

    if (isActive(machineId) && machineId === LOCAL_MACHINE_ID) {
      await refreshDashboard(
        store,
        repo,
        notify,
        refreshOpts,
        opts.refreshRuntime,
      );
      return;
    }

    const generation = session.generation;
    session.connection =
      session.connection.state === 'live'
        ? transitionConnection(session.connection, {
            type: 'set_activity',
            activity: 'sending',
          })
        : transitionConnection(session.connection, {
            type: 'machine_ready',
          });
    session.error = null;
    syncActiveProjection(machineId);
    notify();

    try {
      const res = await repo.getSnapshot({
        machineId,
        sinceSeq: refreshOpts?.forceSnapshot ? null : session.lastEventSeq,
        statsRange: store.state.statsRange,
        activityLimit: ACTIVITY_LIMIT,
      });
      if (session.generation !== generation) return;
      if (res.code !== 0) {
        throw new Error(
          errorOutputOf(
            res.stdout,
            res.stderr,
            `gemba snapshot exited ${res.code}`,
          ),
        );
      }
      if (!applySnapshotToSession(session, res.stdout, runtime.paused)) {
        throw new Error('Failed to parse gemba snapshot --json output');
      }
      syncActiveProjection(machineId);
    } catch (err) {
      if (session.generation !== generation) return;
      const message = err instanceof Error ? err.message : String(err);
      session.error = message;
      session.connection = transitionConnection(session.connection, {
        type: 'fail',
        message,
      });
      syncActiveProjection(machineId);
    } finally {
      if (session.generation === generation) {
        notify();
      }
    }
  };

  const recoverMachine = async (
    runtime: MachineRuntime,
    session: MachineSession,
    reason: string,
    generation: number,
    targetGeneration: number,
    notify: () => void,
  ): Promise<void> => {
    if (
      !client ||
      runtime.paused ||
      runtime.reconnecting ||
      session.generation !== generation ||
      (isActive(runtime.id) &&
        store.state.targetGeneration !== targetGeneration)
    ) {
      return;
    }
    abortRuntimeStream(runtime);
    abortRuntimeWait(runtime);
    runtime.reconnectAttempts += 1;
    if (runtime.reconnectAttempts > maxReconnectAttempts) {
      session.error = reason;
      session.connection = transitionConnection(session.connection, {
        type: 'fail',
        message: reason,
      });
      syncActiveProjection(runtime.id);
      notify();
      return;
    }
    runtime.reconnecting = true;
    const waitAbort = new AbortController();
    runtime.reconnectAbort = waitAbort;
    try {
      session.connection = {
        state: 'reconnecting',
        attempt: runtime.reconnectAttempts,
        reason,
      };
      syncActiveProjection(runtime.id);
      notify();
      await sleep(
        reconnectBackoffMs * runtime.reconnectAttempts,
        waitAbort.signal,
      );
      if (
        waitAbort.signal.aborted ||
        session.generation !== generation ||
        runtime.paused ||
        (isActive(runtime.id) &&
          store.state.targetGeneration !== targetGeneration)
      ) {
        return;
      }
      if (!applyMachineGate(runtime, session, notify)) return;
      session.connection = transitionConnection(session.connection, {
        type: 'machine_ready',
      });
      syncActiveProjection(runtime.id);
      notify();
      const outcome = await client.connect(runtime.target);
      if (
        session.generation !== generation ||
        runtime.paused ||
        (isActive(runtime.id) &&
          store.state.targetGeneration !== targetGeneration)
      ) {
        return;
      }
      await applyOutcome(
        runtime,
        session,
        outcome,
        generation,
        targetGeneration,
        false,
        notify,
      );
    } finally {
      if (runtime.reconnectAbort === waitAbort) {
        runtime.reconnectAbort = null;
      }
      runtime.reconnecting = false;
    }
  };

  const startTunnelStream = (
    runtime: MachineRuntime,
    session: MachineSession,
    sinceSeq: number,
    generation: number,
    targetGeneration: number,
    notify: () => void,
  ): void => {
    if (!client || runtime.paused) return;
    abortRuntimeAll(runtime);
    const controller = new AbortController();
    runtime.streamAbort = controller;
    void client.subscribeEvents(
      sinceSeq,
      {
        onEvent: (seq, event) => {
          if (session.generation !== generation) return;
          runtime.reconnectAttempts = 0;
          if (isActive(runtime.id)) {
            handleTunnelEvents(
              store,
              repo,
              seq,
              event,
              targetGeneration,
              opts.refreshRuntime,
              opts.markPendingRefresh,
              notify,
            );
            session.lastEventSeq = Math.max(
              session.lastEventSeq ?? 0,
              store.state.lastEventSeq ?? 0,
            );
            session.activity = store.state.activity;
            session.connection = store.state.connection;
            return;
          }
          if (seq !== null) {
            session.lastEventSeq = Math.max(session.lastEventSeq ?? 0, seq);
            session.connection = transitionConnection(session.connection, {
              type: 'update_seq',
              seq: session.lastEventSeq,
            });
          }
          const effect = applyLiveEvents(session.activity, {}, [event]);
          session.activity = effect.activity;
          if (effect.shouldReloadQueue || effect.shouldReloadInboxAndStats) {
            void refreshMachine(runtime.id, notify, { forceSnapshot: true });
          }
          notify();
        },
        onSnapshot: (body) => {
          if (session.generation !== generation) return;
          runtime.reconnectAttempts = 0;
          if (isActive(runtime.id)) {
            if (store.state.targetGeneration !== targetGeneration) return;
            applySnapshotBody(store, body, runtime.paused, notify);
            applySnapshotToSession(session, body, runtime.paused);
            return;
          }
          applySnapshotToSession(session, body, runtime.paused);
          notify();
        },
        onRecoverableError: (reason) => {
          if (session.generation !== generation) return;
          void recoverMachine(
            runtime,
            session,
            reason,
            generation,
            targetGeneration,
            notify,
          );
        },
      },
      controller.signal,
      runtime.id,
    );
  };

  const applyOutcome = async (
    runtime: MachineRuntime,
    session: MachineSession,
    outcome: TunnelConnectOutcome,
    generation: number,
    targetGeneration: number,
    refreshFirst: boolean,
    notify: () => void,
  ): Promise<void> => {
    if (outcome.status === 'no_daemon') {
      runtime.reconnectAttempts = 0;
      session.orders = [];
      session.cells = [];
      session.error = null;
      session.connection = transitionConnection(session.connection, {
        type: 'no_daemon',
      });
      if (isActive(runtime.id)) {
        store.state.queue = null;
        store.state.error = null;
        store.state.connection = session.connection;
      }
      notify();
      return;
    }
    if (outcome.status === 'error') {
      session.error = outcome.message;
      session.connection = transitionConnection(session.connection, {
        type: 'fail',
        message: outcome.message,
      });
      syncActiveProjection(runtime.id);
      notify();
      return;
    }
    if (outcome.status === 'connected') {
      session.url = outcome.url;
      const seq = Math.max(session.lastEventSeq ?? 0, outcome.eventSeq);
      session.lastEventSeq = seq;
      session.error = null;
      if (isActive(runtime.id)) {
        store.state.lastEventSeq = Math.max(store.state.lastEventSeq ?? 0, seq);
        store.state.error = null;
      }
      if (refreshFirst) {
        session.connection = transitionConnection(session.connection, {
          type: 'tunnel_started',
        });
        syncActiveProjection(runtime.id);
        notify();
        if (isActive(runtime.id)) {
          await refreshFull(notify);
          if (
            store.state.targetGeneration !== targetGeneration ||
            runtime.paused ||
            store.state.connection.state === 'error' ||
            store.state.error !== null
          ) {
            return;
          }
          session.lastEventSeq = Math.max(
            session.lastEventSeq ?? 0,
            store.state.lastEventSeq ?? 0,
          );
        } else {
          await refreshMachine(runtime.id, notify, { forceSnapshot: true });
          if (
            session.generation !== generation ||
            runtime.paused ||
            session.connection.state === 'error' ||
            session.error !== null
          ) {
            return;
          }
        }
      }
      const nextSeq = session.lastEventSeq ?? seq;
      session.connection = transitionConnection(session.connection, {
        type: 'connected',
        seq: nextSeq,
        activity: 'streaming',
      });
      syncActiveProjection(runtime.id);
      notify();
      startTunnelStream(
        runtime,
        session,
        nextSeq,
        generation,
        targetGeneration,
        notify,
      );
      return;
    }
    runtime.reconnectAttempts = 0;
    if (isActive(runtime.id)) {
      await refreshFull(notify);
    } else {
      await refreshMachine(runtime.id, notify, { forceSnapshot: true });
    }
  };

  const connectMachine = async (
    target: DashboardTarget,
    notify: () => void,
  ): Promise<void> => {
    const session = ensureMachineSession(store, target);
    const runtime = getRuntime(target);
    seedSessionHost(session, getMachines());
    const generation = session.generation;
    const targetGeneration = store.state.targetGeneration;
    runtime.reconnectAttempts = 0;
    runtime.paused = false;
    session.paused = false;
    session.connection = transitionConnection(session.connection, {
      type: 'check_machine',
    });
    syncActiveProjection(runtime.id);
    notify();

    if (!applyMachineGate(runtime, session, notify)) return;

    if (!client) {
      if (isActive(runtime.id)) {
        await refreshFull(notify);
      } else {
        await refreshMachine(runtime.id, notify, { forceSnapshot: true });
      }
      return;
    }

    session.connection = transitionConnection(session.connection, {
      type: 'machine_ready',
    });
    syncActiveProjection(runtime.id);
    notify();

    const outcome = await client.connect(runtime.target);
    if (
      session.generation !== generation ||
      (isActive(runtime.id) &&
        store.state.targetGeneration !== targetGeneration)
    ) {
      return;
    }
    await applyOutcome(
      runtime,
      session,
      outcome,
      generation,
      targetGeneration,
      true,
      notify,
    );
  };

  const disconnectMachine = async (
    machineId: MachineId,
    notify?: () => void,
  ): Promise<void> => {
    const runtime = runtimes.get(machineId);
    const session = store.state.machines[machineId];
    if (runtime) {
      runtime.reconnectAttempts = 0;
      abortRuntimeAll(runtime);
    }
    if (session) {
      session.generation += 1;
      session.url = null;
      session.connection = transitionConnection(session.connection, {
        type: 'disconnect',
      });
    }
    syncActiveProjection(machineId);
    notify?.();
    if (client && (runtime || session)) {
      const target = runtime?.target ?? session?.target;
      if (target) {
        await client.disconnect(target);
      }
    }
  };

  const pause = async (notify?: () => void): Promise<void> => {
    if (globalPaused) return;
    globalPaused = true;
    const disconnects: Promise<void>[] = [];
    for (const runtime of runtimes.values()) {
      runtime.paused = true;
      abortRuntimeAll(runtime);
      const session = store.state.machines[runtime.id];
      if (session) {
        session.paused = true;
        if (session.connection.state === 'live') {
          session.connection = transitionConnection(session.connection, {
            type: 'set_activity',
            activity: 'paused',
          });
        }
      }
      if (client) {
        disconnects.push(client.disconnect(runtime.target));
      }
    }
    const activeId = activeMachineId();
    if (store.state.connection.state === 'live') {
      store.state.connection = transitionConnection(store.state.connection, {
        type: 'set_activity',
        activity: 'paused',
      });
    } else if (store.state.machines[activeId]) {
      projectMachineToState(store, activeId);
    }
    notify?.();
    await Promise.allSettled(disconnects);
  };

  const resume = async (notify: () => void): Promise<void> => {
    if (!globalPaused) return;
    globalPaused = false;
    const targets: DashboardTarget[] = [];
    for (const runtime of runtimes.values()) {
      runtime.paused = false;
      const session = store.state.machines[runtime.id];
      if (session) {
        session.paused = false;
      }
      targets.push(runtime.target);
    }
    if (targets.length === 0) {
      await connectMachine(opts.currentTarget(), notify);
      return;
    }
    await Promise.allSettled(
      targets.map((target) => connectMachine(target, notify)),
    );
  };

  const syncTargets = async (
    targets: readonly DashboardTarget[],
    notify: () => void,
  ): Promise<void> => {
    const desired = new Map<MachineId, DashboardTarget>();
    for (const target of targets) {
      const id = machineIdOf(target.machine);
      if (!desired.has(id)) {
        desired.set(id, {
          machine: target.machine ?? null,
          cwd: target.cwd ?? null,
        });
      }
    }
    if (!desired.has(LOCAL_MACHINE_ID)) {
      const current = opts.currentTarget();
      desired.set(LOCAL_MACHINE_ID, {
        machine: null,
        cwd: current.machine === null ? current.cwd : null,
      });
    }

    const removedIds: MachineId[] = [];
    for (const id of runtimes.keys()) {
      if (!desired.has(id)) {
        removedIds.push(id);
      }
    }
    await Promise.allSettled(
      removedIds.map((id) => disconnectMachine(id, notify)),
    );
    for (const id of removedIds) {
      runtimes.delete(id);
      delete store.state.machines[id];
    }

    const toConnect: DashboardTarget[] = [];
    for (const [id, target] of desired.entries()) {
      const existing = store.state.machines[id];
      const session = ensureMachineSession(store, target);
      const runtime = getRuntime(target);
      seedSessionHost(session, getMachines());
      const blocked = evaluateMachineGate(target.machine, getMachines());
      if (blocked) {
        applyMachineGate(runtime, session, notify);
        continue;
      }
      if (
        !existing ||
        existing.connection.state === 'disconnected' ||
        existing.connection.state === 'machine_offline' ||
        existing.connection.state === 'needs_login' ||
        existing.connection.state === 'no_daemon' ||
        existing.connection.state === 'error'
      ) {
        toConnect.push(target);
      }
    }

    if (toConnect.length === 0) return;
    await Promise.allSettled(
      toConnect.map((target) => connectMachine(target, notify)),
    );
  };

  const connect = (notify: () => void): Promise<void> =>
    connectMachine(opts.currentTarget(), notify);

  const disconnect = (notify?: () => void): Promise<void> =>
    disconnectMachine(activeMachineId(), notify);

  const abortStream = (): void => {
    for (const runtime of runtimes.values()) {
      abortRuntimeAll(runtime);
    }
  };

  const refresh = async (
    notify: () => void,
    refreshOpts?: RefreshOptions,
  ): Promise<void> => {
    const session = ensureMachineSession(store, opts.currentTarget());
    const runtime = getRuntime(session.target);
    if (!applyMachineGate(runtime, session, notify)) return;
    await refreshDashboard(
      store,
      repo,
      notify,
      refreshOpts,
      opts.refreshRuntime,
    );
  };

  const resetForTargetSwitch = async (): Promise<void> => {
    const runtime = runtimes.get(activeMachineId());
    if (runtime) {
      abortRuntimeWait(runtime);
      runtime.reconnectAttempts = 0;
    }
    globalPaused = false;
  };

  return {
    get usesTunnel() {
      return Boolean(client?.connected);
    },
    get isPaused() {
      return globalPaused;
    },
    abortStream,
    resetForTargetSwitch,
    connect,
    connectMachine,
    disconnect,
    disconnectMachine,
    pause,
    resume,
    refresh,
    refreshMachine,
    syncTargets,
  };
};
