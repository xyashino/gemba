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
import type { DashboardRepository } from '../integration/repository.ts';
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
  createEventsLoop,
  type EventsLoopDeps,
  type EventsLoopOutcome,
} from './actions/events-loop.ts';
import {
  loadOrderDetail,
  refreshActivity,
  refreshDashboard,
  type RefreshOptions,
} from './actions/refresh.ts';
import type { DashboardStore } from './store.ts';

export type DashboardFacade = {
  readonly state: DashboardState;
  readonly target: () => DashboardTarget;
  refresh: (notify: () => void, opts?: RefreshOptions) => Promise<void>;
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

export const createDashboardFacade = (
  store: DashboardStore,
  repo: DashboardRepository,
  resolveTarget: () => DashboardTarget,
  eventsLoopDeps?: EventsLoopDeps,
): DashboardFacade => {
  const eventsLoop = createEventsLoop(store, repo, eventsLoopDeps);
  return {
    get state() {
      return store.state;
    },
    target: () => store.state.selectedTarget ?? resolveTarget(),
    refresh: (notify, opts) => refreshDashboard(store, repo, notify, opts),
    stepEvents: (notify) => eventsLoop.step(notify),
    runEventsLoop: (notify, isStopped) => eventsLoop.runLoop(notify, isStopped),
    selectTarget: (target, notify) => {
      store.state.targetGeneration += 1;
      store.state.selectedTarget = {
        machine: target.machine ?? null,
        cwd: target.cwd ?? null,
      };
      store.state.targetPickerOpen = false;
      store.state.page = 0;
      store.state.selectedSlug = null;
      store.state.selectedInboxPath = null;
      store.state.confirmKey = null;
      store.state.loading = false;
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
      store.state.activityLoading = false;
      store.state.version = null;
      store.state.lastEventSeq = null;
      store.state.snapshotSupported = null;
      store.state.pendingRefresh = false;
      store.state.lastChecksAt = null;
      store.state.prPreview = null;
      return refreshDashboard(store, repo, notify, {
        forceChecks: true,
        forceSnapshot: true,
      });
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
    act: (label, args, notify, opts) =>
      runCliAction(store, repo, label, args, notify, opts),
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
      return refreshDashboard(store, repo, notify, { forceSnapshot: true });
    },
    toggleOrder: async (slug, notify) => {
      const next = store.state.selectedSlug === slug ? null : slug;
      store.state.selectedSlug = next;
      store.state.confirmKey = null;
      if (next) {
        await loadOrderDetail(store, repo, next, notify);
      } else {
        notify();
      }
    },
    selectInboxPath: (path) => {
      store.state.selectedInboxPath = path;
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
