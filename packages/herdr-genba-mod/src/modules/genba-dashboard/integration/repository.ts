import type { ExecResult } from 'herdr';
import type {
  ExecFn,
  OpenUrlFn,
} from '../../../shared/integration/herdr-exec.ts';
import {
  CHECKS_TIMEOUT_MS,
  DEFAULT_TIMEOUT_MS,
  PR_ACTION_TIMEOUT_MS,
  PR_REBASE_TIMEOUT_MS,
  PR_SYNC_TIMEOUT_MS,
  PULL_TIMEOUT_MS,
} from '../configuration/constraints.ts';
import type { MergeMethod, SnapshotOptions } from '../domain/models.ts';

export type DashboardRepository = {
  runGenba: (args: readonly string[], timeout?: number) => Promise<ExecResult>;
  getChecks: () => Promise<ExecResult | null>;
  syncPrs: () => Promise<ExecResult | null>;
  getSnapshot: (opts: SnapshotOptions) => Promise<ExecResult>;
  getOrderDetail: (slug: string) => Promise<ExecResult>;
  getPrView: (slug: string) => Promise<ExecResult>;
  mergePr: (slug: string, method: MergeMethod) => Promise<ExecResult>;
  rebasePr: (slug: string) => Promise<ExecResult>;
  pullRepo: () => Promise<ExecResult>;
  openUrl: (url: string) => Promise<ExecResult>;
};

export const createDashboardRepository = (
  execTarget: ExecFn,
  openUrl: OpenUrlFn,
): DashboardRepository => {
  const runGenba = (args: readonly string[], timeout = DEFAULT_TIMEOUT_MS) =>
    execTarget('genba', args, timeout);

  return {
    runGenba,
    getChecks: () =>
      runGenba(['pr', 'checks', '--json'], CHECKS_TIMEOUT_MS).catch(() => null),
    syncPrs: () =>
      runGenba(['pr', 'sync', '--json'], PR_SYNC_TIMEOUT_MS).catch(() => null),
    getSnapshot: () =>
      Promise.resolve({
        code: 2,
        stdout: '',
        stderr: 'snapshot removed',
      }),
    getOrderDetail: (slug) => runGenba(['order', 'show', slug, '--json']),
    getPrView: (slug) =>
      runGenba(['pr', 'view', slug, '--json'], PR_ACTION_TIMEOUT_MS),
    mergePr: (slug, method) =>
      runGenba(
        ['pr', 'merge', slug, '--method', method, '--json'],
        PR_ACTION_TIMEOUT_MS,
      ),
    rebasePr: (slug) =>
      runGenba(['pr', 'rebase', slug, '--json'], PR_REBASE_TIMEOUT_MS),
    pullRepo: () => execTarget('git', ['pull', '--ff-only'], PULL_TIMEOUT_MS),
    openUrl,
  };
};
