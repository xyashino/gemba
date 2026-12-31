import { transitionConnection } from '../domain/connection-fsm.ts';
import { applyLiveEvents } from '../domain/events.ts';
import type { ConnectionState } from '../domain/models.ts';
import { parseSnapshot } from '../integration/mappers.ts';
import type { DashboardRepository } from '../integration/repository.ts';
import {
  loadOrderDetail,
  refreshDashboard,
  type RefreshRuntime,
} from './actions/refresh.ts';
import type { DashboardStore } from './store.ts';

export const sleepWithAbort = (
  ms: number,
  signal: AbortSignal,
): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });

export const gateErrorMessage = (blocked: ConnectionState): string | null =>
  blocked.state === 'machine_offline'
    ? blocked.reason
    : blocked.state === 'needs_login'
      ? `Run ${blocked.command}`
      : blocked.state === 'reconnecting'
        ? blocked.reason
        : null;

export const applySnapshotBody = (
  store: DashboardStore,
  body: string,
  paused: boolean,
  notify: () => void,
): void => {
  const parsed = parseSnapshot(body);
  if (!parsed) return;
  store.state.lastEventSeq = Math.max(
    store.state.lastEventSeq ?? 0,
    parsed.seq,
  );
  if (!parsed.unchanged) {
    store.state.version = parsed.version ?? null;
    store.state.queue = parsed.queue;
    store.state.inbox = parsed.inbox ?? null;
    store.state.incidents = parsed.incidents ?? [];
    store.state.stats = parsed.stats ?? null;
    if (parsed.activity !== undefined) {
      store.state.activity = parsed.activity;
    }
  }
  store.state.connection = transitionConnection(store.state.connection, {
    type: 'connected',
    seq: store.state.lastEventSeq,
    activity: paused ? 'paused' : 'streaming',
  });
  notify();
};

export const handleTunnelEvents = (
  store: DashboardStore,
  repo: DashboardRepository,
  seq: number | null,
  event: unknown,
  generation: number,
  refreshRuntime: RefreshRuntime,
  markPendingRefresh: () => void,
  notify: () => void,
): void => {
  if (store.state.targetGeneration !== generation) return;
  if (seq !== null) {
    store.state.lastEventSeq = Math.max(store.state.lastEventSeq ?? 0, seq);
    store.state.connection = transitionConnection(store.state.connection, {
      type: 'update_seq',
      seq: store.state.lastEventSeq,
    });
  }
  const effect = applyLiveEvents(
    store.state.activity,
    store.state.orderDetails,
    [event],
  );
  store.state.activity = effect.activity;
  store.state.orderDetails = effect.orderDetails;

  if (
    effect.invalidatedSlug &&
    store.state.selectedSlug === effect.invalidatedSlug
  ) {
    void loadOrderDetail(store, repo, effect.invalidatedSlug, notify);
  }

  if (effect.shouldReloadQueue || effect.shouldReloadInboxAndStats) {
    if (store.state.busy || store.state.newOrderOpen) {
      markPendingRefresh();
    } else {
      void refreshDashboard(
        store,
        repo,
        notify,
        { forceSnapshot: true },
        refreshRuntime,
      );
    }
  }
  notify();
};
