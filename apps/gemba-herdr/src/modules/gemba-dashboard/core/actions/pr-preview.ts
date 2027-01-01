import { isSafeHttpUrl } from '../../domain/format.ts';
import type { MergeMethod, OrderItem } from '../../domain/models.ts';
import {
  errorOutputOf,
  parseFirstRebaseEntry,
  parsePrView,
} from '../../integration/mappers.ts';
import type { DashboardRepository } from '../../integration/repository.ts';
import type { DashboardStore } from '../store.ts';
import { refreshDashboard } from './refresh.ts';

export const loadPrPreview = async (
  store: DashboardStore,
  repo: DashboardRepository,
  slug: string,
  notify: () => void,
  prRef = slug,
): Promise<void> => {
  const preview = store.state.prPreview;
  if (!preview || preview.slug !== slug) return;
  preview.loading = true;
  preview.error = null;
  notify();
  try {
    const res = await repo.getPrView(prRef);
    if (!store.state.prPreview || store.state.prPreview.slug !== slug) return;
    if (res.code !== 0) {
      throw new Error(
        errorOutputOf(
          res.stdout,
          res.stderr,
          `gemba pr view exited ${res.code}`,
        ),
      );
    }
    const parsed = parsePrView(res.stdout);
    if (!parsed) {
      throw new Error('Failed to parse gemba pr view --json output');
    }
    store.state.prPreview.data = parsed;
    store.state.prPreview.prUrl =
      parsed.pr.url ?? store.state.prPreview.prUrl ?? null;
  } catch (err) {
    if (store.state.prPreview && store.state.prPreview.slug === slug) {
      store.state.prPreview.error =
        err instanceof Error ? err.message : String(err);
    }
  } finally {
    if (store.state.prPreview && store.state.prPreview.slug === slug) {
      store.state.prPreview.loading = false;
    }
    notify();
  }
};

export const openPrPreview = (
  store: DashboardStore,
  repo: DashboardRepository,
  order: OrderItem,
  notify: () => void,
): Promise<void> => {
  const isExternalPr = Boolean(order.isExternalPr);
  const prNumber = order.prNumber ?? null;
  const prRef =
    isExternalPr && prNumber !== null ? String(prNumber) : order.slug;
  store.state.prPreview = {
    slug: order.slug,
    status: order.status,
    prUrl: order.prUrl ?? null,
    prNumber,
    isExternalPr,
    loading: true,
    error: null,
    notice: null,
    data: null,
    mergeMethod: 'squash',
    confirmingMerge: false,
  };
  return loadPrPreview(store, repo, order.slug, notify, prRef);
};

export const closePrPreview = (store: DashboardStore): void => {
  store.state.prPreview = null;
};

export const setPreviewMergeMethod = (
  store: DashboardStore,
  method: MergeMethod,
): void => {
  if (!store.state.prPreview) return;
  store.state.prPreview.mergeMethod = method;
  store.state.prPreview.confirmingMerge = false;
};

export const cancelPreviewMerge = (store: DashboardStore): void => {
  if (!store.state.prPreview) return;
  store.state.prPreview.confirmingMerge = false;
};

export const triggerPreviewMerge = async (
  store: DashboardStore,
  repo: DashboardRepository,
  notify: () => void,
): Promise<void> => {
  const preview = store.state.prPreview;
  if (!preview || preview.isExternalPr || store.state.busy) return;
  if (!preview.confirmingMerge) {
    preview.confirmingMerge = true;
    preview.error = null;
    notify();
    return;
  }
  const { slug, mergeMethod } = preview;
  store.state.busy = `Merge ${slug}`;
  preview.confirmingMerge = false;
  preview.error = null;
  preview.notice = null;
  notify();
  try {
    const res = await repo.mergePr(slug, mergeMethod);
    if (res.code !== 0) {
      throw new Error(
        errorOutputOf(
          res.stdout,
          res.stderr,
          `Merge failed (exit ${res.code})`,
        ),
      );
    }
    store.state.busy = null;
    store.state.notice = `Merged ${slug} (${mergeMethod})`;
    store.state.prPreview = null;
    await refreshDashboard(store, repo, notify, {
      forceChecks: true,
      forceSnapshot: true,
    });
  } catch (err) {
    store.state.busy = null;
    if (store.state.prPreview && store.state.prPreview.slug === slug) {
      store.state.prPreview.error =
        err instanceof Error ? err.message : String(err);
    } else {
      store.state.error = err instanceof Error ? err.message : String(err);
    }
    notify();
  }
};

export const triggerPreviewRebase = async (
  store: DashboardStore,
  repo: DashboardRepository,
  notify: () => void,
): Promise<void> => {
  const preview = store.state.prPreview;
  if (!preview || preview.isExternalPr || store.state.busy) return;
  const { slug } = preview;
  store.state.busy = `Rebase ${slug}`;
  preview.error = null;
  preview.notice = null;
  preview.confirmingMerge = false;
  notify();
  try {
    const res = await repo.rebasePr(slug);
    const entry = parseFirstRebaseEntry(res.stdout);
    if (res.code !== 0) {
      throw new Error(
        entry?.reason ??
          errorOutputOf(
            res.stdout,
            res.stderr,
            `Rebase failed (exit ${res.code})`,
          ),
      );
    }
    store.state.busy = null;
    if (store.state.prPreview && store.state.prPreview.slug === slug) {
      store.state.prPreview.notice = entry?.status
        ? `Rebase: ${entry.status}${entry.reason ? ` (${entry.reason})` : ''}`
        : 'Rebase complete';
      await loadPrPreview(store, repo, slug, notify);
    }
    await refreshDashboard(store, repo, notify, {
      forceChecks: true,
      forceSnapshot: true,
    });
  } catch (err) {
    store.state.busy = null;
    if (store.state.prPreview && store.state.prPreview.slug === slug) {
      store.state.prPreview.error =
        err instanceof Error ? err.message : String(err);
    } else {
      store.state.error = err instanceof Error ? err.message : String(err);
    }
    notify();
  }
};

export const openPreviewUrl = async (
  store: DashboardStore,
  repo: DashboardRepository,
  url: string | null | undefined,
  notify: () => void,
): Promise<void> => {
  if (!isSafeHttpUrl(url)) return;
  try {
    const res = await repo.openUrl(url);
    if (res.code !== 0 && store.state.prPreview) {
      store.state.prPreview.error = errorOutputOf(
        res.stdout,
        res.stderr,
        `Failed to open URL (exit ${res.code})`,
      );
      notify();
    }
  } catch (err) {
    if (store.state.prPreview) {
      store.state.prPreview.error =
        err instanceof Error ? err.message : String(err);
      notify();
    }
  }
};
