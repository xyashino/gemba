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
import type {
  MergeMethod,
  SnapshotOptions,
  StatsRange,
} from '../domain/models.ts';

export type DashboardRepository = {
  runGenba: (args: readonly string[], timeout?: number) => Promise<ExecResult>;
  getVersion: () => Promise<ExecResult | null>;
  getQueue: () => Promise<ExecResult>;
  getInbox: () => Promise<ExecResult | null>;
  getIncidents: () => Promise<ExecResult | null>;
  getStats: (range: StatsRange) => Promise<ExecResult | null>;
  getChecks: () => Promise<ExecResult | null>;
  syncPrs: () => Promise<ExecResult | null>;
  getActivity: (limit?: number) => Promise<ExecResult | null>;
  getSnapshot: (opts: SnapshotOptions) => Promise<ExecResult>;
  waitEvents: (sinceSeq: number, timeoutMs: number) => Promise<ExecResult>;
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
    getVersion: () => runGenba(['--version']).catch(() => null),
    getQueue: () => runGenba(['order', 'list', '--all', '--json']),
    getInbox: () => runGenba(['order', 'inbox', '--json']).catch(() => null),
    getIncidents: () =>
      runGenba(['incident', 'list', '--json']).catch(() => null),
    getStats: (range) =>
      runGenba(
        range === 'all'
          ? ['stats', '--json']
          : ['stats', '--json', '--since', range],
      ).catch(() => null),
    getChecks: () =>
      runGenba(['pr', 'checks', '--json'], CHECKS_TIMEOUT_MS).catch(() => null),
    syncPrs: () =>
      runGenba(['pr', 'sync', '--json'], PR_SYNC_TIMEOUT_MS).catch(() => null),
    getActivity: () => Promise.resolve(null),
    getSnapshot: () =>
      Promise.resolve({
        code: 2,
        stdout: '',
        stderr: 'snapshot removed',
      }),
    waitEvents: () =>
      Promise.resolve({
        code: 2,
        stdout: '',
        stderr: 'events wait removed',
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
