import {
  ACTIVITY_LIMIT,
  CHECKS_REFRESH_MS,
  PR_SYNC_REFRESH_MS,
} from '../../configuration/constraints.ts';
import { hasOpenPr } from '../../domain/board.ts';
import {
  isConnectionLoading,
  transitionConnection,
} from '../../domain/connection-fsm.ts';
import {
  errorOutputOf,
  isSnapshotUnsupported,
  parseActivityEvents,
  parseChecksMap,
  parseInbox,
  parseIncidents,
  parseOrderDetail,
  parseQueue,
  parseSnapshot,
  parseStats,
  parseSyncUpdatedCount,
} from '../../integration/mappers.ts';
import type { DashboardRepository } from '../../integration/repository.ts';
import type { DashboardStore } from '../store.ts';

export type RefreshOptions = {
  forceChecks?: boolean;
  forceSnapshot?: boolean;
};

export type RefreshRuntime = {
  getSnapshotSupported: () => boolean | null;
  setSnapshotSupported: (supported: boolean | null) => void;
  markPendingRefresh?: () => void;
  clearPendingRefresh?: () => void;
};

const defaultRuntime = (): RefreshRuntime => {
  let supported: boolean | null = null;
  return {
    getSnapshotSupported: () => supported,
    setSnapshotSupported: (next) => {
      supported = next;
    },
  };
};

const pruneSelectedInboxIssue = (store: DashboardStore): void => {
  if (
    store.state.selectedInboxIssue !== null &&
    !(store.state.inbox?.issues ?? []).some(
      (issue) => issue.issueNumber === store.state.selectedInboxIssue,
    )
  ) {
    store.state.selectedInboxIssue = null;
  }
};

const scheduleChecksRefresh = (
  store: DashboardStore,
  repo: DashboardRepository,
  notify: () => void,
  generation: number,
  forceChecks: boolean,
): void => {
  const now = Date.now();
  if (
    !forceChecks &&
    store.state.lastChecksAt !== null &&
    now - store.state.lastChecksAt < CHECKS_REFRESH_MS
  ) {
    return;
  }
  store.state.lastChecksAt = now;
  void repo.getChecks().then((checksRes) => {
    if (store.state.targetGeneration !== generation) return;
    if (!checksRes || (checksRes.code !== 0 && checksRes.code !== 2)) return;
    const checksMap = parseChecksMap(checksRes.stdout);
    if (!checksMap) return;
    store.state.checksBySlug = checksMap;
    notify();
  });
};

const hasDeliveredOpenPr = (store: DashboardStore): boolean =>
  (store.state.queue?.orders ?? []).some(
    (order) => order.status === 'delivered' && hasOpenPr(order),
  );

const schedulePrSync = (
  store: DashboardStore,
  repo: DashboardRepository,
  notify: () => void,
  generation: number,
  forceSync: boolean,
  runtime: RefreshRuntime,
): void => {
  if (!hasDeliveredOpenPr(store)) return;
  const now = Date.now();
  if (
    !forceSync &&
    store.state.lastSyncAt !== null &&
    now - store.state.lastSyncAt < PR_SYNC_REFRESH_MS
  ) {
    return;
  }
  store.state.lastSyncAt = now;
  void repo.syncPrs().then((syncRes) => {
    if (store.state.targetGeneration !== generation) return;
    if (!syncRes || syncRes.code !== 0) return;
    if (parseSyncUpdatedCount(syncRes.stdout) <= 0) return;
    if (isConnectionLoading(store.state.connection) || store.state.busy) {
      runtime.markPendingRefresh?.();
      return;
    }
    void refreshDashboard(
      store,
      repo,
      notify,
      { forceSnapshot: true },
      runtime,
    );
  });
};

const refreshLegacy = async (
  store: DashboardStore,
  repo: DashboardRepository,
  notify: () => void,
  generation: number,
  runtime: RefreshRuntime,
): Promise<void> => {
  const [verRes, queueRes, inboxRes, incRes, statsRes, checksRes] =
    await Promise.all([
      repo.getVersion(),
      repo.getQueue(),
      repo.getInbox(),
      repo.getIncidents(),
      repo.getStats(store.state.statsRange),
      repo.getChecks(),
    ]);
  if (store.state.targetGeneration !== generation) return;
  if (verRes && verRes.code === 0) {
    store.state.version = verRes.stdout.trim() || null;
  }
  if (queueRes.code !== 0) {
    store.state.queue = null;
    throw new Error(
      errorOutputOf(
        queueRes.stdout,
        queueRes.stderr,
        `genba order list exited ${queueRes.code}`,
      ),
    );
  }
  const parsedQueue = parseQueue(queueRes.stdout);
  if (!parsedQueue) {
    throw new Error('Failed to parse genba order list --json output');
  }
  store.state.queue = parsedQueue;
  store.state.inbox =
    inboxRes && inboxRes.code === 0 ? parseInbox(inboxRes.stdout) : null;
  pruneSelectedInboxIssue(store);
  store.state.incidents =
    incRes && incRes.code === 0 ? parseIncidents(incRes.stdout) : [];
  store.state.stats =
    statsRes && statsRes.code === 0 ? parseStats(statsRes.stdout) : null;
  store.state.lastChecksAt = Date.now();
  const checksMap =
    checksRes && (checksRes.code === 0 || checksRes.code === 2)
      ? parseChecksMap(checksRes.stdout)
      : null;
  if (checksMap) {
    store.state.checksBySlug = checksMap;
  }
  store.state.connection = transitionConnection(store.state.connection, {
    type: 'connected',
    seq: store.state.lastEventSeq ?? 0,
    activity: 'streaming',
  });
  schedulePrSync(store, repo, notify, generation, false, runtime);
  if (store.state.selectedSlug) {
    await loadOrderDetail(store, repo, store.state.selectedSlug, notify);
  }
};

export const loadOrderDetail = async (
  store: DashboardStore,
  repo: DashboardRepository,
  slug: string,
  notify: () => void,
): Promise<void> => {
  if (!slug || store.state.loadingDetailSlug === slug) return;
  const generation = store.state.targetGeneration;
  store.state.loadingDetailSlug = slug;
  notify();
  try {
    const res = await repo.getOrderDetail(slug);
    if (store.state.targetGeneration !== generation) return;
    if (res.code === 0) {
      const parsed = parseOrderDetail(res.stdout);
      if (parsed) store.state.orderDetails[slug] = parsed;
    }
  } catch {
    return;
  } finally {
    if (
      store.state.targetGeneration === generation &&
      store.state.loadingDetailSlug === slug
    ) {
      store.state.loadingDetailSlug = null;
      notify();
    }
  }
};

export const refreshActivity = async (
  store: DashboardStore,
  repo: DashboardRepository,
  notify: () => void,
): Promise<void> => {
  if (
    store.state.connection.state === 'live' &&
    store.state.connection.activity === 'sending'
  ) {
    return;
  }
  const generation = store.state.targetGeneration;
  const prevActivity =
    store.state.connection.state === 'live'
      ? store.state.connection.activity
      : null;
  if (prevActivity !== null) {
    store.state.connection = transitionConnection(store.state.connection, {
      type: 'set_activity',
      activity: 'sending',
    });
  }
  try {
    const res = await repo.getActivity();
    if (store.state.targetGeneration !== generation) return;
    if (res && res.code === 0) {
      store.state.activity = parseActivityEvents(res.stdout);
    }
  } finally {
    if (store.state.targetGeneration === generation) {
      if (prevActivity !== null) {
        store.state.connection = transitionConnection(store.state.connection, {
          type: 'set_activity',
          activity: prevActivity,
        });
      }
      notify();
    }
  }
};

export const refreshDashboard = async (
  store: DashboardStore,
  repo: DashboardRepository,
  notify: () => void,
  opts: RefreshOptions = {},
  runtime: RefreshRuntime = defaultRuntime(),
): Promise<void> => {
  const generation = store.state.targetGeneration;
  store.state.connection =
    store.state.connection.state === 'live'
      ? transitionConnection(store.state.connection, {
          type: 'set_activity',
          activity: 'sending',
        })
      : transitionConnection(store.state.connection, {
          type: 'machine_ready',
        });
  store.state.error = null;
  runtime.clearPendingRefresh?.();
  notify();
  try {
    if (runtime.getSnapshotSupported() === false) {
      await refreshLegacy(store, repo, notify, generation, runtime);
      return;
    }
    const res = await repo.getSnapshot({
      sinceSeq: opts.forceSnapshot ? null : store.state.lastEventSeq,
      statsRange: store.state.statsRange,
      activityLimit: ACTIVITY_LIMIT,
    });
    if (store.state.targetGeneration !== generation) return;
    if (res.code !== 0) {
      if (isSnapshotUnsupported(res.code, res.stdout, res.stderr)) {
        runtime.setSnapshotSupported(false);
        store.state.lastEventSeq = null;
        await refreshLegacy(store, repo, notify, generation, runtime);
        return;
      }
      throw new Error(
        errorOutputOf(
          res.stdout,
          res.stderr,
          `genba snapshot exited ${res.code}`,
        ),
      );
    }
    const parsed = parseSnapshot(res.stdout);
    if (!parsed) {
      throw new Error('Failed to parse genba snapshot --json output');
    }
    runtime.setSnapshotSupported(true);
    const nextSeq = Math.max(store.state.lastEventSeq ?? 0, parsed.seq);
    store.state.lastEventSeq = nextSeq;
    if (!parsed.unchanged) {
      store.state.version = parsed.version ?? null;
      store.state.queue = parsed.queue;
      store.state.inbox = parsed.inbox ?? null;
      pruneSelectedInboxIssue(store);
      store.state.incidents = parsed.incidents ?? [];
      store.state.stats = parsed.stats ?? null;
      store.state.activity = parsed.activity ?? [];
    }
    store.state.connection = transitionConnection(store.state.connection, {
      type: 'connected',
      seq: nextSeq,
      activity: 'streaming',
    });
    scheduleChecksRefresh(
      store,
      repo,
      notify,
      generation,
      Boolean(opts.forceChecks),
    );
    schedulePrSync(
      store,
      repo,
      notify,
      generation,
      Boolean(opts.forceChecks),
      runtime,
    );
    if (!parsed.unchanged && store.state.selectedSlug) {
      await loadOrderDetail(store, repo, store.state.selectedSlug, notify);
    }
  } catch (err) {
    if (store.state.targetGeneration === generation) {
      const message = err instanceof Error ? err.message : String(err);
      store.state.error = message;
      store.state.connection = transitionConnection(store.state.connection, {
        type: 'fail',
        message,
      });
    }
  } finally {
    if (store.state.targetGeneration === generation) {
      notify();
    }
  }
};
