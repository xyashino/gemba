import { DEFAULT_TIMEOUT_MS } from '../../configuration/constraints.ts';
import { errorOutputOf } from '../../integration/mappers.ts';
import type { DashboardRepository } from '../../integration/repository.ts';
import type { DashboardStore } from '../store.ts';
import { refreshDashboard } from './refresh.ts';

export type CliActionOptions = {
  timeout?: number;
  formatNotice?: (stdout: string) => string;
  onSuccess?: (stdout: string) => void;
};

export const runCliAction = async (
  store: DashboardStore,
  repo: DashboardRepository,
  label: string,
  args: readonly string[],
  notify: () => void,
  opts: CliActionOptions = {},
): Promise<void> => {
  if (store.state.busy) return;
  store.state.confirmKey = null;
  store.state.busy = label;
  store.state.error = null;
  store.state.notice = null;
  store.state.noticeUrl = null;
  notify();
  try {
    const res = await repo.runGemba(args, opts.timeout ?? DEFAULT_TIMEOUT_MS);
    if (res.code !== 0) {
      throw new Error(
        errorOutputOf(
          res.stdout,
          res.stderr,
          `${label} failed (exit ${res.code})`,
        ),
      );
    }
    store.state.notice = opts.formatNotice
      ? opts.formatNotice(res.stdout)
      : `${label} ok`;
    opts.onSuccess?.(res.stdout);
    store.state.busy = null;
    await refreshDashboard(store, repo, notify, {
      forceChecks: true,
      forceSnapshot: true,
    });
  } catch (err) {
    store.state.error = err instanceof Error ? err.message : String(err);
    store.state.busy = null;
    notify();
  }
};
