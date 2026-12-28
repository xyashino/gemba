import { UPDATE_CHECK_COOLDOWN_MS } from '../../configuration/constraints.ts';
import {
  errorOutputOf,
  parseChecksMap,
  parseInbox,
  parseIncidents,
  parseOrderDetail,
  parseQueue,
  parseStats,
  parseUpdateCheck,
} from '../../integration/mappers.ts';
import type { DashboardRepository } from '../../integration/repository.ts';
import type { DashboardStore } from '../store.ts';

const shouldCheckUpdate = (store: DashboardStore, now: number): boolean =>
  store.lastUpdateCheckAt === null ||
  now - store.lastUpdateCheckAt >= UPDATE_CHECK_COOLDOWN_MS;

export const loadOrderDetail = async (
  store: DashboardStore,
  repo: DashboardRepository,
  slug: string,
  notify: () => void,
): Promise<void> => {
  if (!slug || store.state.loadingDetailSlug === slug) return;
  store.state.loadingDetailSlug = slug;
  notify();
  try {
    const res = await repo.getOrderDetail(slug);
    if (res.code === 0) {
      const parsed = parseOrderDetail(res.stdout);
      if (parsed) store.state.orderDetails[slug] = parsed;
    }
  } catch {
    // Best-effort detail load; row remains usable without step history.
  } finally {
    if (store.state.loadingDetailSlug === slug) {
      store.state.loadingDetailSlug = null;
    }
    notify();
  }
};

export const refreshDashboard = async (
  store: DashboardStore,
  repo: DashboardRepository,
  notify: () => void,
  now = Date.now(),
): Promise<void> => {
  store.state.loading = true;
  store.state.error = null;
  notify();
  const checkUpdate = shouldCheckUpdate(store, now);
  if (checkUpdate) {
    store.lastUpdateCheckAt = now;
  }
  try {
    const [verRes, updateRes, queueRes, inboxRes, incRes, statsRes, checksRes] =
      await Promise.all([
        repo.getVersion(),
        checkUpdate ? repo.checkUpdate() : Promise.resolve(null),
        repo.getQueue(),
        repo.getInbox(),
        repo.getIncidents(),
        repo.getStats(store.state.statsRange),
        repo.getChecks(),
      ]);
    if (verRes && verRes.code === 0) {
      store.state.version = verRes.stdout.trim() || null;
    }
    if (updateRes && updateRes.code === 0) {
      store.state.updateInfo = parseUpdateCheck(updateRes.stdout);
    }
    if (queueRes.code !== 0) {
      store.state.queue = null;
      throw new Error(
        errorOutputOf(
          queueRes.stdout,
          queueRes.stderr,
          `genba queue exited ${queueRes.code}`,
        ),
      );
    }
    const parsedQueue = parseQueue(queueRes.stdout);
    if (!parsedQueue) {
      throw new Error('Failed to parse genba queue --json output');
    }
    store.state.queue = parsedQueue;
    store.state.inbox =
      inboxRes && inboxRes.code === 0 ? parseInbox(inboxRes.stdout) : null;
    if (
      store.state.selectedInboxPath &&
      !(store.state.inbox?.files ?? []).some(
        (f) => f.path === store.state.selectedInboxPath,
      )
    ) {
      store.state.selectedInboxPath = null;
    }
    store.state.incidents =
      incRes && incRes.code === 0 ? parseIncidents(incRes.stdout) : [];
    store.state.stats =
      statsRes && statsRes.code === 0 ? parseStats(statsRes.stdout) : null;
    const checksMap =
      checksRes && (checksRes.code === 0 || checksRes.code === 2)
        ? parseChecksMap(checksRes.stdout)
        : null;
    if (checksMap) {
      store.state.checksBySlug = checksMap;
    }
    if (store.state.selectedSlug) {
      await loadOrderDetail(store, repo, store.state.selectedSlug, notify);
    }
  } catch (err) {
    store.state.error = err instanceof Error ? err.message : String(err);
  } finally {
    store.state.loading = false;
    notify();
  }
};
