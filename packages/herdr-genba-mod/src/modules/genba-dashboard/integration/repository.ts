import type { ExecResult } from 'herdr';
import type {
  ExecFn,
  OpenUrlFn,
} from '../../../shared/integration/herdr-exec.ts';
import {
  ACTIVITY_LIMIT,
  CHECKS_TIMEOUT_MS,
  DEFAULT_TIMEOUT_MS,
  PR_ACTION_TIMEOUT_MS,
  PR_REBASE_TIMEOUT_MS,
  PULL_TIMEOUT_MS,
} from '../configuration/constraints.ts';
import type { MergeMethod, StatsRange } from '../domain/models.ts';

export type DashboardRepository = {
  runGenba: (args: readonly string[], timeout?: number) => Promise<ExecResult>;
  getVersion: () => Promise<ExecResult | null>;
  getQueue: () => Promise<ExecResult>;
  getInbox: () => Promise<ExecResult | null>;
  getIncidents: () => Promise<ExecResult | null>;
  getStats: (range: StatsRange) => Promise<ExecResult | null>;
  getChecks: () => Promise<ExecResult | null>;
  getActivity: (limit?: number) => Promise<ExecResult | null>;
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
    getQueue: () => runGenba(['queue', '--all', '--json']),
    getInbox: () => runGenba(['orders', 'inbox', '--json']).catch(() => null),
    getIncidents: () => runGenba(['incident', '--json']).catch(() => null),
    getStats: (range) =>
      runGenba(
        range === 'all'
          ? ['stats', '--json']
          : ['stats', '--json', '--since', range],
      ).catch(() => null),
    getChecks: () =>
      runGenba(['checks', '--json'], CHECKS_TIMEOUT_MS).catch(() => null),
    getActivity: (limit = ACTIVITY_LIMIT) =>
      runGenba(['watch', '--once', '--limit', String(limit), '--json']).catch(
        () => null,
      ),
    getOrderDetail: (slug) => runGenba(['order', slug, '--json']),
    getPrView: (slug) =>
      runGenba(['pr', 'view', slug, '--json'], PR_ACTION_TIMEOUT_MS),
    mergePr: (slug, method) =>
      runGenba(
        ['pr', 'merge', slug, '--method', method, '--json'],
        PR_ACTION_TIMEOUT_MS,
      ),
    rebasePr: (slug) =>
      runGenba(['rebase', slug, '--json'], PR_REBASE_TIMEOUT_MS),
    pullRepo: () => execTarget('git', ['pull', '--ff-only'], PULL_TIMEOUT_MS),
    openUrl,
  };
};
