import {
  ACTIVITY_LIMIT,
  CHECKS_REFRESH_MS,
  INBOX_REFRESH_MS,
  OPEN_PRS_REFRESH_MS,
  PR_SYNC_REFRESH_MS,
} from '../../configuration/constraints.ts';
import { hasOpenPr } from '../../domain/board.ts';
import {
  isConnectionLoading,
  transitionConnection,
} from '../../domain/connection-fsm.ts';
import { machineIdOf } from '../../domain/models.ts';
import {
  errorOutputOf,
  parseChecksMap,
  parseInbox,
  parseOpenPrs,
  parseOrderDetail,
  parseSnapshot,
  parseSyncUpdatedCount,
} from '../../integration/mappers.ts';
import type { DashboardRepository } from '../../integration/repository.ts';
import { ensureMachineSession, type DashboardStore } from '../store.ts';

export type RefreshOptions = {
  forceChecks?: boolean;
  forceSnapshot?: boolean;
};

export type RefreshRuntime = {
  markPendingRefresh?: () => void;
  clearPendingRefresh?: () => void;
};

const defaultRuntime = (): RefreshRuntime => ({});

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

const scheduleInboxRefresh = (
  store: DashboardStore,
  repo: DashboardRepository,
  notify: () => void,
  generation: number,
  forceInbox: boolean,
): void => {
  const now = Date.now();
  if (
    !forceInbox &&
    store.state.lastInboxAt !== null &&
    now - store.state.lastInboxAt < INBOX_REFRESH_MS
  ) {
    return;
  }
  store.state.lastInboxAt = now;
  void repo.getInbox().then((inboxRes) => {
    if (store.state.targetGeneration !== generation) return;
    if (!inboxRes || inboxRes.code !== 0) return;
    const inbox = parseInbox(inboxRes.stdout);
    if (!inbox) return;
    store.state.inbox = inbox;
    pruneSelectedInboxIssue(store);
    notify();
  });
};

const scheduleOpenPrsRefresh = (
  store: DashboardStore,
  repo: DashboardRepository,
  notify: () => void,
  generation: number,
  forceOpenPrs: boolean,
): void => {
  const now = Date.now();
  if (
    !forceOpenPrs &&
    store.state.lastOpenPrsAt !== null &&
    now - store.state.lastOpenPrsAt < OPEN_PRS_REFRESH_MS
  ) {
    return;
  }
  store.state.lastOpenPrsAt = now;
  void repo.getOpenPrs().then((prsRes) => {
    if (store.state.targetGeneration !== generation) return;
    if (!prsRes || prsRes.code !== 0) return;
    const openPrs = parseOpenPrs(prsRes.stdout);
    if (!openPrs) return;
    store.state.openPrs = openPrs;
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
    const activeTarget = store.state.selectedTarget ?? {
      machine: null,
      cwd: null,
    };
    const machineId = machineIdOf(activeTarget.machine);
    const res = await repo.getSnapshot({
      machineId,
      sinceSeq: opts.forceSnapshot ? null : store.state.lastEventSeq,
      statsRange: store.state.statsRange,
      activityLimit: ACTIVITY_LIMIT,
    });
    if (store.state.targetGeneration !== generation) return;
    if (res.code !== 0) {
      throw new Error(
        errorOutputOf(
          res.stdout,
          res.stderr,
          `gemba snapshot exited ${res.code}`,
        ),
      );
    }
    const parsed = parseSnapshot(res.stdout);
    if (!parsed) {
      throw new Error('Failed to parse gemba snapshot --json output');
    }
    const nextSeq = Math.max(store.state.lastEventSeq ?? 0, parsed.seq);
    store.state.lastEventSeq = nextSeq;
    const snapshotHasInbox =
      !parsed.unchanged && parsed.inbox !== null && parsed.inbox !== undefined;
    if (!parsed.unchanged) {
      store.state.version = parsed.version ?? null;
      store.state.currentHost = parsed.host ?? store.state.currentHost;
      store.state.queue = parsed.queue;
      if (snapshotHasInbox) {
        store.state.inbox = parsed.inbox ?? null;
        store.state.lastInboxAt = Date.now();
        pruneSelectedInboxIssue(store);
      }
      store.state.incidents = parsed.incidents ?? [];
      store.state.stats = parsed.stats ?? null;
      store.state.activity = parsed.activity ?? [];
    }
    store.state.connection = transitionConnection(store.state.connection, {
      type: 'connected',
      seq: nextSeq,
      activity: 'streaming',
    });
    const session = ensureMachineSession(store, activeTarget);
    session.lastEventSeq = nextSeq;
    session.connection = store.state.connection;
    session.error = null;
    if (!parsed.unchanged) {
      session.version = parsed.version ?? null;
      session.host = parsed.host ?? session.host;
      session.projects = parsed.projects ?? session.projects;
      session.orders = parsed.queue.orders ?? [];
      session.cells = parsed.queue.cells ?? [];
      session.desiredCells = parsed.queue.desired ?? 0;
      session.incidents = parsed.incidents ?? [];
      session.stats = parsed.stats ?? null;
      session.activity = parsed.activity ?? [];
    }
    scheduleChecksRefresh(
      store,
      repo,
      notify,
      generation,
      Boolean(opts.forceChecks),
    );
    if (!snapshotHasInbox) {
      scheduleInboxRefresh(
        store,
        repo,
        notify,
        generation,
        Boolean(opts.forceChecks || opts.forceSnapshot),
      );
    }
    scheduleOpenPrsRefresh(
      store,
      repo,
      notify,
      generation,
      Boolean(opts.forceChecks || opts.forceSnapshot),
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
      const activeTarget = store.state.selectedTarget ?? {
        machine: null,
        cwd: null,
      };
      const session = ensureMachineSession(store, activeTarget);
      session.error = message;
      session.connection = store.state.connection;
    }
  } finally {
    if (store.state.targetGeneration === generation) {
      notify();
    }
  }
};
