import {
  errorOutputOf,
  parseChecksMap,
  parseDoctorReport,
  parseInbox,
  parseIncidents,
  parseOrderDetail,
  parseQueue,
  parseStats,
} from '../../integration/mappers.ts';
import type { DashboardRepository } from '../../integration/repository.ts';
import type { DashboardStore } from '../store.ts';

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

export const refreshDoctor = async (
  store: DashboardStore,
  repo: DashboardRepository,
  notify: () => void,
): Promise<void> => {
  if (store.state.loadingDoctor) return;
  store.state.loadingDoctor = true;
  store.state.error = null;
  notify();
  try {
    const res = await repo.getDoctor();
    // genba doctor exits 1 when any check fails while still printing valid JSON.
    if (res.code !== 0 && res.code !== 1) {
      throw new Error(
        errorOutputOf(
          res.stdout,
          res.stderr,
          `genba doctor exited ${res.code}`,
        ),
      );
    }
    const parsed = parseDoctorReport(res.stdout);
    if (!parsed) {
      throw new Error('Failed to parse genba doctor --json output');
    }
    store.state.doctor = parsed;
  } catch (err) {
    store.state.error = err instanceof Error ? err.message : String(err);
  } finally {
    store.state.loadingDoctor = false;
    notify();
  }
};

export const refreshDashboard = async (
  store: DashboardStore,
  repo: DashboardRepository,
  notify: () => void,
): Promise<void> => {
  store.state.loading = true;
  store.state.error = null;
  notify();
  try {
    const [verRes, queueRes, inboxRes, incRes, statsRes, checksRes] =
      await Promise.all([
        repo.getVersion(),
        repo.getQueue(),
        repo.getInbox(),
        repo.getIncidents(),
        repo.getStats(store.state.statsRange),
        repo.getChecks(),
      ]);
    if (verRes && verRes.code === 0) {
      store.state.version = verRes.stdout.trim() || null;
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
