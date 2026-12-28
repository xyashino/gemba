import {
  EVENTS_WAIT_BACKOFF_MS,
  EVENTS_WAIT_IDLE_MS,
  EVENTS_WAIT_TIMEOUT_MS,
} from '../../configuration/constraints.ts';
import { transitionConnection } from '../../domain/connection-fsm.ts';
import { applyLiveEvents } from '../../domain/events.ts';
import {
  isSnapshotUnsupported,
  parseEventsWait,
} from '../../integration/mappers.ts';
import type { DashboardRepository } from '../../integration/repository.ts';
import type { DashboardStore } from '../store.ts';
import {
  loadOrderDetail,
  refreshDashboard,
  type RefreshRuntime,
} from './refresh.ts';

export type EventsLoopOutcome = 'continue' | 'backoff' | 'idle';

export type EventsLoopDeps = {
  timeoutMs?: number;
  backoffMs?: number;
  idleMs?: number;
  sleep?: (ms: number) => Promise<void>;
  onEvents?: (notify: () => void) => Promise<void>;
  onPendingRefresh?: () => void;
  refreshRuntime?: RefreshRuntime;
};

export type EventsLoopController = {
  readonly inFlight: boolean;
  step: (notify: () => void) => Promise<EventsLoopOutcome>;
  runLoop: (notify: () => void, isStopped?: () => boolean) => Promise<void>;
};

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

export const createEventsLoop = (
  store: DashboardStore,
  repo: DashboardRepository,
  deps: EventsLoopDeps = {},
): EventsLoopController => {
  const timeoutMs = deps.timeoutMs ?? EVENTS_WAIT_TIMEOUT_MS;
  const backoffMs = deps.backoffMs ?? EVENTS_WAIT_BACKOFF_MS;
  const idleMs = deps.idleMs ?? EVENTS_WAIT_IDLE_MS;
  const sleep = deps.sleep ?? defaultSleep;
  const onEvents =
    deps.onEvents ??
    ((notify: () => void) =>
      refreshDashboard(
        store,
        repo,
        notify,
        { forceSnapshot: true },
        deps.refreshRuntime,
      ));

  let inFlight = false;

  const step = async (notify: () => void): Promise<EventsLoopOutcome> => {
    if (inFlight) return 'idle';
    if (
      deps.refreshRuntime?.getSnapshotSupported() === false ||
      store.state.lastEventSeq === null
    ) {
      return 'idle';
    }
    const generation = store.state.targetGeneration;
    const sinceSeq = store.state.lastEventSeq;
    inFlight = true;
    try {
      const res = await repo.waitEvents(sinceSeq, timeoutMs);
      if (store.state.targetGeneration !== generation) return 'continue';
      if (res.code !== 0) {
        if (isSnapshotUnsupported(res.code, res.stdout, res.stderr)) {
          deps.refreshRuntime?.setSnapshotSupported(false);
          return 'idle';
        }
        return 'backoff';
      }
      const parsed = parseEventsWait(res.stdout);
      if (!parsed) return 'backoff';
      if (parsed.events.length > 0) {
        const nextSeq = Math.max(store.state.lastEventSeq ?? 0, parsed.seq);
        store.state.lastEventSeq = nextSeq;
        store.state.connection = transitionConnection(store.state.connection, {
          type: 'update_seq',
          seq: nextSeq,
        });
        const effect = applyLiveEvents(
          store.state.activity,
          store.state.orderDetails,
          parsed.events,
        );
        store.state.activity = effect.activity;
        store.state.orderDetails = effect.orderDetails;

        if (!effect.shouldReloadQueue && !effect.shouldReloadInboxAndStats) {
          if (
            effect.invalidatedSlug &&
            store.state.selectedSlug === effect.invalidatedSlug
          ) {
            await loadOrderDetail(store, repo, effect.invalidatedSlug, notify);
          } else {
            notify();
          }
          return 'continue';
        }

        if (store.state.busy || store.state.newOrderOpen) {
          deps.onPendingRefresh?.();
          notify();
        } else {
          await onEvents(notify);
        }
        return 'continue';
      }
      return 'continue';
    } catch {
      if (store.state.targetGeneration !== generation) return 'continue';
      return 'backoff';
    } finally {
      inFlight = false;
    }
  };

  const runLoop = async (
    notify: () => void,
    isStopped: () => boolean = () => false,
  ): Promise<void> => {
    while (!isStopped()) {
      if (deps.refreshRuntime?.getSnapshotSupported() === false) return;
      if (store.state.lastEventSeq === null) {
        await sleep(idleMs);
        continue;
      }
      const outcome = await step(notify);
      if (outcome === 'backoff') {
        await sleep(backoffMs);
      } else if (outcome === 'idle') {
        await sleep(idleMs);
      }
    }
  };

  return {
    get inFlight() {
      return inFlight;
    },
    step,
    runLoop,
  };
};
