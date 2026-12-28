import type { SharedMachineEntry } from '../../../shared/domain/genba-machine.ts';
import {
  RECONNECT_BACKOFF_MS,
  RECONNECT_MAX_ATTEMPTS,
} from '../configuration/constraints.ts';
import {
  evaluateMachineGate,
  isConnectionLoading,
  transitionConnection,
} from '../domain/connection-fsm.ts';
import { applyLiveEvents } from '../domain/events.ts';
import type {
  ActivityFilter,
  DashboardState,
  DashboardTab,
  DashboardTarget,
  HistoryFilter,
  KeyInput,
  MergeMethod,
  ModalField,
  OrderItem,
  OrderPriority,
  StatsRange,
  StatusFilter,
} from '../domain/models.ts';
import {
  createArchivedOrderStorage,
  type ArchivedOrderStorage,
} from '../integration/archived-storage.ts';
import type { GenbaClient } from '../integration/genba-client.ts';
import { parseSnapshot } from '../integration/mappers.ts';
import type { DashboardRepository } from '../integration/repository.ts';
import {
  createEventsLoop,
  type EventsLoopDeps,
  type EventsLoopOutcome,
} from './actions/events-loop.ts';
import {
  applyClipboardPaste,
  applyModalKey,
  closeNewOrder,
  openNewOrder,
  submitNewOrder,
} from './actions/new-order.ts';
import type { CliActionOptions } from './actions/order-actions.ts';
import { pullRepo, runCliAction } from './actions/order-actions.ts';
import {
  cancelPreviewMerge,
  closePrPreview,
  openPrPreview,
  openPreviewUrl,
  setPreviewMergeMethod,
  triggerPreviewMerge,
  triggerPreviewRebase,
} from './actions/pr-preview.ts';
import {
  loadOrderDetail,
  refreshActivity,
  refreshDashboard,
  type RefreshOptions,
  type RefreshRuntime,
} from './actions/refresh.ts';
import type { DashboardStore } from './store.ts';

export type FacadeOptions = {
  eventsLoopDeps?: EventsLoopDeps;
  client?: GenbaClient;
  getMachines?: () => readonly SharedMachineEntry[];
  reconnectBackoffMs?: number;
  maxReconnectAttempts?: number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
};

export type DashboardFacade = {
  readonly state: DashboardState;
  readonly isLoading: boolean;
  readonly pendingRefresh: boolean;
  readonly snapshotSupported: boolean | null;
  readonly usesTunnel: boolean;
  readonly isPaused: boolean;
  readonly target: () => DashboardTarget;
  refresh: (notify: () => void, opts?: RefreshOptions) => Promise<void>;
  connect: (notify: () => void) => Promise<void>;
  disconnect: (notify?: () => void) => Promise<void>;
  pause: (notify?: () => void) => Promise<void>;
  resume: (notify: () => void) => Promise<void>;
  stepEvents: (notify: () => void) => Promise<EventsLoopOutcome>;
  runEventsLoop: (
    notify: () => void,
    isStopped?: () => boolean,
  ) => Promise<void>;
  selectTarget: (target: DashboardTarget, notify: () => void) => Promise<void>;
  toggleTargetPicker: () => void;
  closeTargetPicker: () => void;
  refreshActivity: (notify: () => void) => Promise<void>;
  loadOrderDetail: (slug: string, notify: () => void) => Promise<void>;
  act: (
    label: string,
    args: readonly string[],
    notify: () => void,
    opts?: CliActionOptions,
  ) => Promise<void>;
  pullRepo: (notify: () => void) => Promise<void>;
  openUrl: (url: string) => void;
  selectTab: (tab: DashboardTab) => void;
  selectFilter: (filter: StatusFilter) => void;
  selectActivityFilter: (filter: ActivityFilter) => void;
  selectPage: (page: number) => void;
  selectHistoryFilter: (filter: HistoryFilter) => void;
  selectHistoryPage: (page: number) => void;
  selectStatsRange: (range: StatsRange, notify: () => void) => Promise<void>;
  toggleOrder: (slug: string, notify: () => void) => Promise<void>;
  archiveOrder: (slug: string) => void;
  unarchiveOrder: (slug: string) => void;
  selectInboxPath: (path: string) => void;
  armConfirm: (key: string | null) => void;
  openNewOrder: () => void;
  closeNewOrder: () => void;
  setNewOrderField: (field: ModalField) => void;
  setNewOrderLine: (line: string) => void;
  setNewOrderPriority: (priority: OrderPriority) => void;
  setNewOrderParent: (parent: string) => void;
  handleModalKey: (e: KeyInput) => ReturnType<typeof applyModalKey>;
  pasteIntoModal: (value: string | null | undefined) => void;
  submitNewOrder: (notify: () => void) => Promise<void>;
  openPrPreview: (order: OrderItem, notify: () => void) => Promise<void>;
  closePrPreview: () => void;
  setPreviewMergeMethod: (method: MergeMethod) => void;
  cancelPreviewMerge: () => void;
  triggerPreviewMerge: (notify: () => void) => Promise<void>;
  triggerPreviewRebase: (notify: () => void) => Promise<void>;
  openPreviewUrl: (
    url: string | null | undefined,
    notify: () => void,
  ) => Promise<void>;
};

const defaultGetMachines = (): readonly SharedMachineEntry[] => [];

const defaultSleep = (ms: number, signal: AbortSignal): Promise<void> =>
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

export const createDashboardFacade = (
  store: DashboardStore,
  repo: DashboardRepository,
  resolveTarget: () => DashboardTarget,
  options: FacadeOptions | EventsLoopDeps = {},
  archivedStorage: ArchivedOrderStorage = createArchivedOrderStorage(),
): DashboardFacade => {
  const opts: FacadeOptions =
    'client' in options ||
    'getMachines' in options ||
    'eventsLoopDeps' in options ||
    'reconnectBackoffMs' in options ||
    'maxReconnectAttempts' in options ||
    'sleep' in options
      ? (options as FacadeOptions)
      : { eventsLoopDeps: options as EventsLoopDeps };
  const getMachines = opts.getMachines ?? defaultGetMachines;
  const client = opts.client ?? null;
  const reconnectBackoffMs = opts.reconnectBackoffMs ?? RECONNECT_BACKOFF_MS;
  const maxReconnectAttempts =
    opts.maxReconnectAttempts ?? RECONNECT_MAX_ATTEMPTS;
  const sleep = opts.sleep ?? defaultSleep;

  let snapshotSupported: boolean | null = null;
  let pendingRefresh = false;
  let paused = false;
  let streamAbort: AbortController | null = null;
  let reconnectAbort: AbortController | null = null;
  let reconnecting = false;
  let reconnectAttempts = 0;

  const runtime: RefreshRuntime = {
    getSnapshotSupported: () => snapshotSupported,
    setSnapshotSupported: (next) => {
      snapshotSupported = next;
    },
    clearPendingRefresh: () => {
      pendingRefresh = false;
    },
  };

  const eventsLoop = createEventsLoop(store, repo, {
    ...opts.eventsLoopDeps,
    refreshRuntime: runtime,
    onPendingRefresh: () => {
      pendingRefresh = true;
    },
  });

  const abortTunnelStream = (): void => {
    if (streamAbort) {
      streamAbort.abort();
      streamAbort = null;
    }
    if (reconnectAbort) {
      reconnectAbort.abort();
      reconnectAbort = null;
    }
  };

  const currentTarget = (): DashboardTarget =>
    store.state.selectedTarget ?? resolveTarget();

  const applyMachineGate = (notify: () => void): boolean => {
    const target = currentTarget();
    const blocked = evaluateMachineGate(target.machine, getMachines());
    if (!blocked) return true;
    abortTunnelStream();
    store.state.connection = blocked;
    store.state.error =
      blocked.state === 'machine_offline'
        ? blocked.reason
        : blocked.state === 'needs_login'
          ? `Run ${blocked.command}`
          : blocked.state === 'reconnecting'
            ? blocked.reason
            : null;
    notify();
    return false;
  };

  const applySnapshotBody = (body: string, notify: () => void): void => {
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
      store.state.activity = parsed.activity ?? [];
    }
    store.state.connection = transitionConnection(store.state.connection, {
      type: 'connected',
      seq: store.state.lastEventSeq,
      activity: paused ? 'paused' : 'streaming',
    });
    notify();
  };

  const handleTunnelEvents = (
    seq: number | null,
    event: unknown,
    generation: number,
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
        pendingRefresh = true;
      } else {
        void refreshDashboard(
          store,
          repo,
          notify,
          { forceSnapshot: true },
          runtime,
        );
      }
    }
    notify();
  };

  const recoverTunnel = async (
    reason: string,
    generation: number,
    notify: () => void,
  ): Promise<void> => {
    if (
      !client ||
      paused ||
      reconnecting ||
      store.state.targetGeneration !== generation
    ) {
      return;
    }
    abortTunnelStream();
    reconnectAttempts += 1;
    if (reconnectAttempts > maxReconnectAttempts) {
      store.state.error = reason;
      store.state.connection = transitionConnection(store.state.connection, {
        type: 'fail',
        message: reason,
      });
      notify();
      return;
    }
    reconnecting = true;
    const waitAbort = new AbortController();
    reconnectAbort = waitAbort;
    try {
      store.state.connection = {
        state: 'reconnecting',
        attempt: reconnectAttempts,
        reason,
      };
      notify();
      await sleep(reconnectBackoffMs * reconnectAttempts, waitAbort.signal);
      if (
        waitAbort.signal.aborted ||
        store.state.targetGeneration !== generation ||
        paused
      ) {
        return;
      }
      if (!applyMachineGate(notify)) return;
      store.state.connection = transitionConnection(store.state.connection, {
        type: 'machine_ready',
      });
      notify();
      const outcome = await client.connect(currentTarget());
      if (store.state.targetGeneration !== generation || paused) return;
      if (outcome.status === 'no_daemon') {
        reconnectAttempts = 0;
        store.state.queue = null;
        store.state.connection = transitionConnection(store.state.connection, {
          type: 'no_daemon',
        });
        notify();
        return;
      }
      if (outcome.status === 'connected') {
        const seq = Math.max(store.state.lastEventSeq ?? 0, outcome.eventSeq);
        store.state.lastEventSeq = seq;
        store.state.error = null;
        store.state.connection = transitionConnection(store.state.connection, {
          type: 'connected',
          seq,
          activity: 'streaming',
        });
        notify();
        startTunnelStream(seq, generation, notify);
        return;
      }
      if (outcome.status === 'error') {
        store.state.error = outcome.message;
        store.state.connection = transitionConnection(store.state.connection, {
          type: 'fail',
          message: outcome.message,
        });
        notify();
        return;
      }
      reconnectAttempts = 0;
      await refreshDashboard(
        store,
        repo,
        notify,
        { forceChecks: true, forceSnapshot: true },
        runtime,
      );
    } finally {
      if (reconnectAbort === waitAbort) {
        reconnectAbort = null;
      }
      reconnecting = false;
    }
  };

  const startTunnelStream = (
    sinceSeq: number,
    generation: number,
    notify: () => void,
  ): void => {
    if (!client || paused) return;
    abortTunnelStream();
    const controller = new AbortController();
    streamAbort = controller;
    void client.subscribeEvents(
      sinceSeq,
      {
        onEvent: (seq, event) => {
          reconnectAttempts = 0;
          handleTunnelEvents(seq, event, generation, notify);
        },
        onSnapshot: (body) => {
          if (store.state.targetGeneration !== generation) return;
          reconnectAttempts = 0;
          applySnapshotBody(body, notify);
        },
        onRecoverableError: (reason) => {
          if (store.state.targetGeneration !== generation) return;
          void recoverTunnel(reason, generation, notify);
        },
      },
      controller.signal,
    );
  };

  const connect = async (notify: () => void): Promise<void> => {
    const generation = store.state.targetGeneration;
    reconnectAttempts = 0;
    store.state.connection = transitionConnection(store.state.connection, {
      type: 'check_machine',
    });
    notify();
    if (!applyMachineGate(notify)) return;
    if (!client) {
      await refreshDashboard(
        store,
        repo,
        notify,
        { forceChecks: true, forceSnapshot: true },
        runtime,
      );
      return;
    }
    store.state.connection = transitionConnection(store.state.connection, {
      type: 'machine_ready',
    });
    notify();
    const outcome = await client.connect(currentTarget());
    if (store.state.targetGeneration !== generation) return;
    if (outcome.status === 'no_daemon') {
      store.state.queue = null;
      store.state.error = null;
      store.state.connection = transitionConnection(store.state.connection, {
        type: 'no_daemon',
      });
      notify();
      return;
    }
    if (outcome.status === 'error') {
      store.state.error = outcome.message;
      store.state.connection = transitionConnection(store.state.connection, {
        type: 'fail',
        message: outcome.message,
      });
      notify();
      return;
    }
    if (outcome.status === 'connected') {
      store.state.error = null;
      const seq = Math.max(store.state.lastEventSeq ?? 0, outcome.eventSeq);
      store.state.lastEventSeq = seq;
      store.state.connection = transitionConnection(store.state.connection, {
        type: 'tunnel_started',
      });
      notify();
      await refreshDashboard(
        store,
        repo,
        notify,
        { forceChecks: true, forceSnapshot: true },
        runtime,
      );
      if (store.state.targetGeneration !== generation || paused) return;
      if (
        store.state.connection.state === 'error' ||
        store.state.error !== null
      ) {
        return;
      }
      store.state.connection = transitionConnection(store.state.connection, {
        type: 'connected',
        seq: store.state.lastEventSeq ?? seq,
        activity: 'streaming',
      });
      notify();
      startTunnelStream(store.state.lastEventSeq ?? seq, generation, notify);
      return;
    }
    await refreshDashboard(
      store,
      repo,
      notify,
      { forceChecks: true, forceSnapshot: true },
      runtime,
    );
  };

  const disconnect = async (notify?: () => void): Promise<void> => {
    const previousTarget = currentTarget();
    reconnectAttempts = 0;
    abortTunnelStream();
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
    abortTunnelStream();
    if (store.state.connection.state === 'live') {
      store.state.connection = transitionConnection(store.state.connection, {
        type: 'set_activity',
        activity: 'paused',
      });
      notify?.();
    }
    if (client) {
      await client.disconnect(currentTarget());
    }
  };

  const resume = async (notify: () => void): Promise<void> => {
    if (!paused) return;
    paused = false;
    await connect(notify);
  };

  const gatedRefresh = async (
    notify: () => void,
    refreshOpts?: RefreshOptions,
  ): Promise<void> => {
    if (!applyMachineGate(notify)) return;
    await refreshDashboard(store, repo, notify, refreshOpts, runtime);
  };

  store.state.archivedSlugs = archivedStorage.load(currentTarget());

  return {
    get state() {
      return store.state;
    },
    get isLoading() {
      return isConnectionLoading(store.state.connection);
    },
    get pendingRefresh() {
      return pendingRefresh;
    },
    get snapshotSupported() {
      return snapshotSupported;
    },
    get usesTunnel() {
      return Boolean(client?.connected);
    },
    get isPaused() {
      return paused;
    },
    target: currentTarget,
    refresh: gatedRefresh,
    connect,
    disconnect,
    pause,
    resume,
    stepEvents: (notify) => {
      if (paused || !applyMachineGate(notify)) return Promise.resolve('idle');
      return eventsLoop.step(notify);
    },
    runEventsLoop: (notify, isStopped) =>
      eventsLoop.runLoop(
        notify,
        () => paused || (isStopped ? isStopped() : false),
      ),
    selectTarget: async (target, notify) => {
      const previousTarget = currentTarget();
      abortTunnelStream();
      if (client) {
        await client.disconnect(previousTarget);
      }
      store.state.targetGeneration += 1;
      store.state.selectedTarget = {
        machine: target.machine ?? null,
        cwd: target.cwd ?? null,
      };
      store.state.archivedSlugs = archivedStorage.load(
        store.state.selectedTarget,
      );
      store.state.targetPickerOpen = false;
      store.state.page = 0;
      store.state.selectedSlug = null;
      store.state.selectedInboxPath = null;
      store.state.confirmKey = null;
      store.state.error = null;
      store.state.notice = null;
      store.state.queue = null;
      store.state.checksBySlug = {};
      store.state.orderDetails = {};
      store.state.loadingDetailSlug = null;
      store.state.inbox = null;
      store.state.incidents = [];
      store.state.stats = null;
      store.state.activity = [];
      store.state.version = null;
      store.state.lastEventSeq = null;
      store.state.lastChecksAt = null;
      store.state.prPreview = null;
      store.state.connection = transitionConnection(store.state.connection, {
        type: 'disconnect',
      });
      snapshotSupported = null;
      pendingRefresh = false;
      paused = false;
      reconnectAttempts = 0;
      await connect(notify);
    },
    toggleTargetPicker: () => {
      store.state.targetPickerOpen = !store.state.targetPickerOpen;
    },
    closeTargetPicker: () => {
      store.state.targetPickerOpen = false;
    },
    refreshActivity: (notify) => refreshActivity(store, repo, notify),
    loadOrderDetail: (slug, notify) =>
      loadOrderDetail(store, repo, slug, notify),
    act: (label, args, notify, actionOpts) =>
      runCliAction(store, repo, label, args, notify, actionOpts),
    pullRepo: (notify) => pullRepo(store, repo, notify),
    openUrl: (url) => {
      if (!url) return;
      repo.openUrl(url).catch(() => {});
    },
    selectTab: (tab) => {
      store.state.tab = tab;
      store.state.confirmKey = null;
    },
    selectFilter: (filter) => {
      store.state.filter = filter;
      store.state.page = 0;
      store.state.selectedSlug = null;
    },
    selectActivityFilter: (filter) => {
      store.state.activityFilter = filter;
    },
    selectPage: (page) => {
      store.state.page = page;
      store.state.selectedSlug = null;
    },
    selectHistoryFilter: (filter) => {
      store.state.historyFilter = filter;
      store.state.historyPage = 0;
      store.state.selectedSlug = null;
    },
    selectHistoryPage: (page) => {
      store.state.historyPage = page;
      store.state.selectedSlug = null;
    },
    selectStatsRange: (range, notify) => {
      store.state.statsRange = range;
      return gatedRefresh(notify, { forceSnapshot: true });
    },
    toggleOrder: async (slug, notify) => {
      const next = store.state.selectedSlug === slug ? null : slug;
      store.state.selectedSlug = next;
      store.state.selectedInboxPath = null;
      store.state.confirmKey = null;
      if (next) {
        await loadOrderDetail(store, repo, next, notify);
      } else {
        notify();
      }
    },
    archiveOrder: (slug) => {
      if (store.state.archivedSlugs.includes(slug)) return;
      store.state.archivedSlugs = [...store.state.archivedSlugs, slug];
      if (store.state.selectedSlug === slug) {
        store.state.selectedSlug = null;
      }
      store.state.confirmKey = null;
      archivedStorage.save(currentTarget(), store.state.archivedSlugs);
    },
    unarchiveOrder: (slug) => {
      if (!store.state.archivedSlugs.includes(slug)) return;
      store.state.archivedSlugs = store.state.archivedSlugs.filter(
        (item) => item !== slug,
      );
      if (store.state.selectedSlug === slug) {
        store.state.selectedSlug = null;
      }
      store.state.confirmKey = null;
      archivedStorage.save(currentTarget(), store.state.archivedSlugs);
    },
    selectInboxPath: (path) => {
      store.state.selectedInboxPath =
        store.state.selectedInboxPath === path ? null : path;
      if (store.state.selectedInboxPath) {
        store.state.selectedSlug = null;
      }
      store.state.confirmKey = null;
    },
    armConfirm: (key) => {
      store.state.confirmKey = key;
    },
    openNewOrder: () => openNewOrder(store),
    closeNewOrder: () => closeNewOrder(store),
    setNewOrderField: (field) => {
      store.state.newOrderField = field;
    },
    setNewOrderLine: (line) => {
      store.state.newOrderDraft.line = line;
      store.state.newOrderError = null;
    },
    setNewOrderPriority: (priority) => {
      store.state.newOrderDraft.priority = priority;
    },
    setNewOrderParent: (parent) => {
      store.state.newOrderDraft.parent = parent;
    },
    handleModalKey: (e) => applyModalKey(store, e),
    pasteIntoModal: (value) => applyClipboardPaste(store, value),
    submitNewOrder: (notify) => submitNewOrder(store, repo, notify),
    openPrPreview: (order, notify) => openPrPreview(store, repo, order, notify),
    closePrPreview: () => closePrPreview(store),
    setPreviewMergeMethod: (method) => setPreviewMergeMethod(store, method),
    cancelPreviewMerge: () => cancelPreviewMerge(store),
    triggerPreviewMerge: (notify) => triggerPreviewMerge(store, repo, notify),
    triggerPreviewRebase: (notify) => triggerPreviewRebase(store, repo, notify),
    openPreviewUrl: (url, notify) => openPreviewUrl(store, repo, url, notify),
  };
};
