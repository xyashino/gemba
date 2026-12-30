import type { SharedMachineEntry } from '../../../shared/domain/genba-machine.ts';
import {
  evaluateMachineGate,
  transitionConnection,
} from '../domain/connection-fsm.ts';
import type { DashboardTarget } from '../domain/models.ts';
import type { GenbaClient } from '../integration/genba-client.ts';
import type { DashboardStore } from './store.ts';
import { gateErrorMessage } from './tunnel-events.ts';

export type TunnelConnectOutcome = Awaited<ReturnType<GenbaClient['connect']>>;

export type TunnelReconnectOptions = {
  client: GenbaClient;
  backoffMs: number;
  maxAttempts: number;
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  getMachines: () => readonly SharedMachineEntry[];
  currentTarget: () => DashboardTarget;
  isPaused: () => boolean;
  abortStream: () => void;
  applyOutcome: (
    outcome: TunnelConnectOutcome,
    generation: number,
    refreshFirst: boolean,
    notify: () => void,
  ) => Promise<void>;
};

export type TunnelReconnect = {
  reset: () => void;
  abortWait: () => void;
  recover: (
    reason: string,
    generation: number,
    notify: () => void,
  ) => Promise<void>;
};

export const setConnectionFailure = (
  store: DashboardStore,
  message: string,
  notify: () => void,
): void => {
  store.state.error = message;
  store.state.connection = transitionConnection(store.state.connection, {
    type: 'fail',
    message,
  });
  notify();
};

export const setConnectionNoDaemon = (
  store: DashboardStore,
  notify: () => void,
): void => {
  store.state.queue = null;
  store.state.error = null;
  store.state.connection = transitionConnection(store.state.connection, {
    type: 'no_daemon',
  });
  notify();
};

export const applyMachineGate = (
  store: DashboardStore,
  target: DashboardTarget,
  machines: readonly SharedMachineEntry[],
  abortStream: () => void,
  notify: () => void,
): boolean => {
  const blocked = evaluateMachineGate(target.machine, machines);
  if (!blocked) return true;
  abortStream();
  store.state.connection = blocked;
  store.state.error = gateErrorMessage(blocked);
  notify();
  return false;
};

export const createTunnelReconnect = (
  store: DashboardStore,
  opts: TunnelReconnectOptions,
): TunnelReconnect => {
  let reconnectAbort: AbortController | null = null;
  let reconnecting = false;
  let attempts = 0;

  const abortWait = (): void => {
    if (reconnectAbort) {
      reconnectAbort.abort();
      reconnectAbort = null;
    }
  };

  const reset = (): void => {
    attempts = 0;
  };

  const recover = async (
    reason: string,
    generation: number,
    notify: () => void,
  ): Promise<void> => {
    if (
      opts.isPaused() ||
      reconnecting ||
      store.state.targetGeneration !== generation
    ) {
      return;
    }
    opts.abortStream();
    abortWait();
    attempts += 1;
    if (attempts > opts.maxAttempts) {
      setConnectionFailure(store, reason, notify);
      return;
    }
    reconnecting = true;
    const waitAbort = new AbortController();
    reconnectAbort = waitAbort;
    try {
      store.state.connection = {
        state: 'reconnecting',
        attempt: attempts,
        reason,
      };
      notify();
      await opts.sleep(opts.backoffMs * attempts, waitAbort.signal);
      if (
        waitAbort.signal.aborted ||
        store.state.targetGeneration !== generation ||
        opts.isPaused()
      ) {
        return;
      }
      if (
        !applyMachineGate(
          store,
          opts.currentTarget(),
          opts.getMachines(),
          opts.abortStream,
          notify,
        )
      ) {
        return;
      }
      store.state.connection = transitionConnection(store.state.connection, {
        type: 'machine_ready',
      });
      notify();
      const outcome = await opts.client.connect(opts.currentTarget());
      if (store.state.targetGeneration !== generation || opts.isPaused()) {
        return;
      }
      await opts.applyOutcome(outcome, generation, false, notify);
    } finally {
      if (reconnectAbort === waitAbort) {
        reconnectAbort = null;
      }
      reconnecting = false;
    }
  };

  return { reset, abortWait, recover };
};
