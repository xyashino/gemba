import type { SharedMachineEntry } from '../../../shared/domain/genba-machine.ts';
import {
  RECONNECT_BACKOFF_MS,
  RECONNECT_MAX_ATTEMPTS,
} from '../configuration/constraints.ts';
import { transitionConnection } from '../domain/connection-fsm.ts';
import type { DashboardTarget } from '../domain/models.ts';
import type { GenbaClient } from '../integration/genba-client.ts';
import type { DashboardRepository } from '../integration/repository.ts';
import {
  refreshDashboard,
  type RefreshOptions,
  type RefreshRuntime,
} from './actions/refresh.ts';
import type { DashboardStore } from './store.ts';
import {
  applySnapshotBody,
  handleTunnelEvents,
  sleepWithAbort,
} from './tunnel-events.ts';
import {
  applyMachineGate as gateMachine,
  createTunnelReconnect,
  setConnectionFailure,
  setConnectionNoDaemon,
  type TunnelConnectOutcome,
} from './tunnel-reconnect.ts';

export type ConnectionControllerOptions = {
  client?: GenbaClient;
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
  disconnect: (notify?: () => void) => Promise<void>;
  pause: (notify?: () => void) => Promise<void>;
  resume: (notify: () => void) => Promise<void>;
  refresh: (notify: () => void, opts?: RefreshOptions) => Promise<void>;
};

const defaultGetMachines = (): readonly SharedMachineEntry[] => [];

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

  let paused = false;
  let streamAbort: AbortController | null = null;

  const abortOnlyStream = (): void => {
    if (streamAbort) {
      streamAbort.abort();
      streamAbort = null;
    }
  };

  const setFailure = (message: string, notify: () => void): void => {
    setConnectionFailure(store, message, notify);
  };

  const setNoDaemon = (notify: () => void): void => {
    reconnect?.reset();
    setConnectionNoDaemon(store, notify);
  };

  const refreshFull = (notify: () => void): Promise<void> =>
    refreshDashboard(
      store,
      repo,
      notify,
      { forceChecks: true, forceSnapshot: true },
      opts.refreshRuntime,
    );

  const applyMachineGate = (notify: () => void): boolean =>
    gateMachine(
      store,
      opts.currentTarget(),
      getMachines(),
      abortStream,
      notify,
    );

  const startTunnelStream = (
    sinceSeq: number,
    generation: number,
    notify: () => void,
  ): void => {
    if (!client || paused) return;
    abortStream();
    const controller = new AbortController();
    streamAbort = controller;
    void client.subscribeEvents(
      sinceSeq,
      {
        onEvent: (seq, event) => {
          reconnect?.reset();
          handleTunnelEvents(
            store,
            repo,
            seq,
            event,
            generation,
            opts.refreshRuntime,
            opts.markPendingRefresh,
            notify,
          );
        },
        onSnapshot: (body) => {
          if (store.state.targetGeneration !== generation) return;
          reconnect?.reset();
          applySnapshotBody(store, body, paused, notify);
        },
        onRecoverableError: (reason) => {
          if (store.state.targetGeneration !== generation) return;
          void reconnect?.recover(reason, generation, notify);
        },
      },
      controller.signal,
    );
  };

  const startConnectedTunnel = async (
    eventSeq: number,
    generation: number,
    refreshFirst: boolean,
    notify: () => void,
  ): Promise<void> => {
    const seq = Math.max(store.state.lastEventSeq ?? 0, eventSeq);
    store.state.lastEventSeq = seq;
    store.state.error = null;
    if (refreshFirst) {
      store.state.connection = transitionConnection(store.state.connection, {
        type: 'tunnel_started',
      });
      notify();
      await refreshFull(notify);
      if (
        store.state.targetGeneration !== generation ||
        paused ||
        store.state.connection.state === 'error' ||
        store.state.error !== null
      ) {
        return;
      }
    }
    const nextSeq = store.state.lastEventSeq ?? seq;
    store.state.connection = transitionConnection(store.state.connection, {
      type: 'connected',
      seq: nextSeq,
      activity: 'streaming',
    });
    notify();
    startTunnelStream(nextSeq, generation, notify);
  };

  const applyOutcome = async (
    outcome: TunnelConnectOutcome,
    generation: number,
    refreshFirst: boolean,
    notify: () => void,
  ): Promise<void> => {
    if (outcome.status === 'no_daemon') {
      setNoDaemon(notify);
      return;
    }
    if (outcome.status === 'error') {
      setFailure(outcome.message, notify);
      return;
    }
    if (outcome.status === 'connected') {
      await startConnectedTunnel(
        outcome.eventSeq,
        generation,
        refreshFirst,
        notify,
      );
      return;
    }
    reconnect?.reset();
    await refreshFull(notify);
  };

  const reconnect = client
    ? createTunnelReconnect(store, {
        client,
        backoffMs: reconnectBackoffMs,
        maxAttempts: maxReconnectAttempts,
        sleep,
        getMachines,
        currentTarget: opts.currentTarget,
        isPaused: () => paused,
        abortStream: abortOnlyStream,
        applyOutcome,
      })
    : null;

  const abortStream = (): void => {
    abortOnlyStream();
    reconnect?.abortWait();
  };

  const connect = async (notify: () => void): Promise<void> => {
    const generation = store.state.targetGeneration;
    reconnect?.reset();
    store.state.connection = transitionConnection(store.state.connection, {
      type: 'check_machine',
    });
    notify();
    if (!applyMachineGate(notify)) return;
    if (!client) {
      await refreshFull(notify);
      return;
    }
    store.state.connection = transitionConnection(store.state.connection, {
      type: 'machine_ready',
    });
    notify();
    const outcome = await client.connect(opts.currentTarget());
    if (store.state.targetGeneration !== generation) return;
    await applyOutcome(outcome, generation, true, notify);
  };

  const disconnect = async (notify?: () => void): Promise<void> => {
    const previousTarget = opts.currentTarget();
    reconnect?.reset();
    abortStream();
    store.state.connection = transitionConnection(store.state.connection, {
      type: 'disconnect',
    });
    notify?.();
    if (client) {
      await client.disconnect(previousTarget);
    }
  };

  const pause = async (notify?: () => void): Promise<void> => {
    if (paused) return;
    paused = true;
    abortStream();
    if (store.state.connection.state === 'live') {
      store.state.connection = transitionConnection(store.state.connection, {
        type: 'set_activity',
        activity: 'paused',
      });
      notify?.();
    }
    if (client) {
      await client.disconnect(opts.currentTarget());
    }
  };

  const resume = async (notify: () => void): Promise<void> => {
    if (!paused) return;
    paused = false;
    await connect(notify);
  };

  const refresh = async (
    notify: () => void,
    refreshOpts?: RefreshOptions,
  ): Promise<void> => {
    if (!applyMachineGate(notify)) return;
    await refreshDashboard(
      store,
      repo,
      notify,
      refreshOpts,
      opts.refreshRuntime,
    );
  };

  const resetForTargetSwitch = async (): Promise<void> => {
    const previousTarget = opts.currentTarget();
    abortStream();
    if (client) {
      await client.disconnect(previousTarget);
    }
    paused = false;
    reconnect?.reset();
  };

  return {
    get usesTunnel() {
      return Boolean(client?.connected);
    },
    get isPaused() {
      return paused;
    },
    abortStream,
    resetForTargetSwitch,
    connect,
    disconnect,
    pause,
    resume,
    refresh,
  };
};
