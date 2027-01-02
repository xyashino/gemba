import type { SharedMachineEntry } from '../../../shared/domain/gemba-machine.ts';
import { UPDATE_TIMEOUT_MS } from '../configuration/constraints.ts';
import {
  isConnectionLive,
  isConnectionLoading,
  transitionConnection,
} from '../domain/connection-fsm.ts';
import type {
  ActivityFilter,
  DashboardState,
  DashboardTab,
  DashboardTarget,
  HistoryFilter,
  IncidentItem,
  MachineId,
  MachinePickerState,
  MachineSession,
  MergeMethod,
  OrderItem,
  StatsRange,
  StatusFilter,
} from '../domain/models.ts';
import { machineIdOf } from '../domain/models.ts';
import type { GembaClient } from '../integration/gemba-client.ts';
import type { DashboardRepository } from '../integration/repository.ts';
import {
  scaleMachineCells,
  startMachine,
  stopMachine,
  updateMachine,
  type StartServerFn,
  type UpdateServerFn,
} from './actions/machine-actions.ts';
import type { CliActionOptions } from './actions/order-actions.ts';
import { pullRepo, runCliAction } from './actions/order-actions.ts';
import {
  closeMachinePicker,
  openMachinePicker,
  promoteToMachine,
  unlockFailedPromotion,
} from './actions/promote.ts';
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
  type RefreshOptions,
  type RefreshRuntime,
} from './actions/refresh.ts';
import { createConnectionController } from './connection-controller.ts';
import {
  allIncidents,
  allOrders,
  localMachine,
  onlineCount,
  orderedMachines,
  projectMachineToState,
  vpsMachines,
  type DashboardStore,
} from './store.ts';

export type FacadeOptions = {
  client?: GembaClient;
  getMachines?: () => readonly SharedMachineEntry[];
  startServer?: StartServerFn;
  updateServer?: UpdateServerFn;
  reconnectBackoffMs?: number;
  maxReconnectAttempts?: number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
};

export type DashboardFacade = {
  readonly state: DashboardState;
  readonly isLoading: boolean;
  readonly pendingRefresh: boolean;
  readonly usesTunnel: boolean;
  readonly isPaused: boolean;
  readonly target: () => DashboardTarget;
  localMachine: () => MachineSession | null;
  vpsMachines: () => MachineSession[];
  allMachines: () => MachineSession[];
  allOrders: () => OrderItem[];
  allIncidents: () => IncidentItem[];
  onlineCount: () => number;
  syncPool: (
    targets: readonly DashboardTarget[],
    notify: () => void,
  ) => Promise<void>;
  refresh: (notify: () => void, opts?: RefreshOptions) => Promise<void>;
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
  scaleMachineCells: (
    machineId: MachineId,
    count: number,
    notify: () => void,
  ) => Promise<void>;
  stopMachine: (machineId: MachineId, notify: () => void) => Promise<void>;
  startMachine: (machineId: MachineId, notify: () => void) => Promise<void>;
  updateMachine: (machineId: MachineId, notify: () => void) => Promise<void>;
  pause: (notify?: () => void) => Promise<void>;
  resume: (notify: () => void) => Promise<void>;
  selectTarget: (target: DashboardTarget, notify: () => void) => Promise<void>;
  toggleTargetPicker: () => void;
  closeTargetPicker: () => void;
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
  selectMachineFilter: (filter: MachineId | 'all') => void;
  selectRepoFilter: (filter: string | 'all') => void;
  openMachinePicker: (
    request: MachinePickerState['request'],
    notify: () => void,
  ) => Promise<void>;
  closeMachinePicker: () => void;
  promoteToMachine: (
    request: MachinePickerState['request'],
    machineId: MachineId,
    notify: () => void,
  ) => Promise<void>;
  unlockFailedPromotion: (notify: () => void) => Promise<void>;
  selectFilter: (filter: StatusFilter) => void;
  selectActivityFilter: (filter: ActivityFilter) => void;
  selectPage: (page: number) => void;
  selectHistoryFilter: (filter: HistoryFilter) => void;
  selectHistoryPage: (page: number) => void;
  selectStatsRange: (range: StatsRange, notify: () => void) => Promise<void>;
  toggleOrder: (slug: string, notify: () => void) => Promise<void>;
  togglePlanCollapsed: (key: string) => void;
  selectInboxIssue: (issueNumber: number) => void;
  armConfirm: (key: string | null) => void;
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

export const createDashboardFacade = (
  store: DashboardStore,
  repo: DashboardRepository,
  resolveTarget: () => DashboardTarget,
  opts: FacadeOptions = {},
): DashboardFacade => {
  let pendingRefresh = false;

  const currentTarget = (): DashboardTarget =>
    store.state.selectedTarget ?? resolveTarget();

  const refreshRuntime: RefreshRuntime = {
    markPendingRefresh: () => {
      pendingRefresh = true;
    },
    clearPendingRefresh: () => {
      pendingRefresh = false;
    },
  };

  const connection = createConnectionController(store, repo, {
    ...opts,
    currentTarget,
    refreshRuntime,
    markPendingRefresh: () => {
      pendingRefresh = true;
    },
  });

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
    get usesTunnel() {
      return connection.usesTunnel;
    },
    get isPaused() {
      return connection.isPaused;
    },
    target: currentTarget,
    localMachine: () => localMachine(store.state),
    vpsMachines: () => vpsMachines(store.state),
    allMachines: () => orderedMachines(store.state),
    allOrders: () => allOrders(store.state),
    allIncidents: () => allIncidents(store.state),
    onlineCount: () => onlineCount(store.state),
    syncPool: connection.syncTargets,
    refresh: connection.refresh,
    connect: connection.connect,
    connectMachine: connection.connectMachine,
    disconnect: connection.disconnect,
    disconnectMachine: connection.disconnectMachine,
    scaleMachineCells: (machineId, count, notify) =>
      scaleMachineCells(
        store,
        opts.client,
        currentTarget,
        machineId,
        count,
        (refreshNotify, refreshOpts) =>
          connection.refreshMachine(machineId, refreshNotify, refreshOpts),
        notify,
      ),
    stopMachine: (machineId, notify) =>
      stopMachine(
        store,
        opts.client,
        currentTarget,
        connection.disconnectMachine,
        machineId,
        notify,
      ),
    startMachine: (machineId, notify) =>
      startMachine(
        store,
        opts.startServer ?? (() => repo.runGemba(['server', 'start'])),
        connection.connectMachine,
        machineId,
        notify,
      ),
    updateMachine: (machineId, notify) =>
      updateMachine(
        store,
        opts.updateServer ??
          (() => repo.runGemba(['update', '--json'], UPDATE_TIMEOUT_MS)),
        currentTarget,
        connection.connectMachine,
        (id, refreshNotify, refreshOpts) =>
          connection.refreshMachine(id, refreshNotify, refreshOpts),
        machineId,
        notify,
      ),
    pause: connection.pause,
    resume: connection.resume,
    selectTarget: async (target, notify) => {
      await connection.resetForTargetSwitch();
      store.state.targetGeneration += 1;
      store.state.selectedTarget = {
        machine: target.machine ?? null,
        cwd: target.cwd ?? null,
      };
      store.state.targetPickerOpen = false;
      store.state.page = 0;
      store.state.selectedSlug = null;
      store.state.selectedInboxIssue = null;
      store.state.confirmKey = null;
      store.state.error = null;
      store.state.notice = null;
      store.state.noticeUrl = null;
      store.state.queue = null;
      store.state.checksBySlug = {};
      store.state.orderDetails = {};
      store.state.loadingDetailSlug = null;
      store.state.inbox = null;
      store.state.openPrs = [];
      store.state.incidents = [];
      store.state.stats = null;
      store.state.activity = [];
      store.state.version = null;
      store.state.currentHost = null;
      store.state.collapsedPlans = {};
      store.state.lastEventSeq = null;
      store.state.lastChecksAt = null;
      store.state.lastInboxAt = null;
      store.state.lastOpenPrsAt = null;
      store.state.lastSyncAt = null;
      store.state.prPreview = null;
      store.state.connection = transitionConnection(store.state.connection, {
        type: 'disconnect',
      });
      pendingRefresh = false;
      const nextMachineId = machineIdOf(target.machine);
      if (store.state.machines[nextMachineId]) {
        projectMachineToState(store, nextMachineId);
      }
      await connection.connect(notify);
    },
    toggleTargetPicker: () => {
      store.state.targetPickerOpen = !store.state.targetPickerOpen;
    },
    closeTargetPicker: () => {
      store.state.targetPickerOpen = false;
    },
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
    selectMachineFilter: (filter) => {
      store.state.selectedMachineFilter = filter;
      store.state.selectedSlug = null;
    },
    selectRepoFilter: (filter) => {
      store.state.selectedRepoFilter = filter;
      store.state.selectedSlug = null;
    },
    openMachinePicker: (request, notify) =>
      openMachinePicker(store, repo, request, notify),
    closeMachinePicker: () => closeMachinePicker(store),
    promoteToMachine: (request, machineId, notify) =>
      promoteToMachine(
        store,
        repo,
        opts.client,
        connection.refreshMachine,
        request,
        machineId,
        notify,
      ),
    unlockFailedPromotion: (notify) =>
      unlockFailedPromotion(store, repo, notify),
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
    selectStatsRange: async (range, notify) => {
      store.state.statsRange = range;
      const liveIds = orderedMachines(store.state)
        .filter((session) => isConnectionLive(session.connection))
        .map((session) => session.id);
      if (liveIds.length === 0) {
        await connection.refresh(notify, { forceSnapshot: true });
        return;
      }
      await Promise.allSettled(
        liveIds.map((machineId) =>
          connection.refreshMachine(machineId, notify, { forceSnapshot: true }),
        ),
      );
    },
    toggleOrder: async (slug, notify) => {
      const next = store.state.selectedSlug === slug ? null : slug;
      store.state.selectedSlug = next;
      store.state.selectedInboxIssue = null;
      store.state.confirmKey = null;
      const isExternalPr =
        next !== null &&
        store.state.openPrs.some(
          (pr) => !pr.orderSlug && `pr-${pr.number}` === next,
        );
      if (next && !isExternalPr) {
        await loadOrderDetail(store, repo, next, notify);
      } else {
        notify();
      }
    },
    togglePlanCollapsed: (key) => {
      store.state.collapsedPlans[key] = !store.state.collapsedPlans[key];
    },
    selectInboxIssue: (issueNumber) => {
      store.state.selectedInboxIssue =
        store.state.selectedInboxIssue === issueNumber ? null : issueNumber;
      if (store.state.selectedInboxIssue !== null) {
        store.state.selectedSlug = null;
      }
      store.state.confirmKey = null;
    },
    armConfirm: (key) => {
      store.state.confirmKey = key;
    },
    openPrPreview: (order, notify) => openPrPreview(store, repo, order, notify),
    closePrPreview: () => closePrPreview(store),
    setPreviewMergeMethod: (method) => setPreviewMergeMethod(store, method),
    cancelPreviewMerge: () => cancelPreviewMerge(store),
    triggerPreviewMerge: (notify) => triggerPreviewMerge(store, repo, notify),
    triggerPreviewRebase: (notify) => triggerPreviewRebase(store, repo, notify),
    openPreviewUrl: (url, notify) => openPreviewUrl(store, repo, url, notify),
  };
};
