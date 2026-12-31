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
import type { GenbaClient } from './genba-client.ts';
import { parseJson, parseServerHost } from './mappers.ts';

export type DashboardRepository = {
  runGenba: (args: readonly string[], timeout?: number) => Promise<ExecResult>;
  getChecks: () => Promise<ExecResult | null>;
  getInbox: () => Promise<ExecResult | null>;
  syncPrs: () => Promise<ExecResult | null>;
  getSnapshot: (opts: SnapshotOptions) => Promise<ExecResult>;
  getOrderDetail: (slug: string) => Promise<ExecResult>;
  getPrView: (slug: string) => Promise<ExecResult>;
  mergePr: (slug: string, method: MergeMethod) => Promise<ExecResult>;
  rebasePr: (slug: string) => Promise<ExecResult>;
  pullRepo: () => Promise<ExecResult>;
  openUrl: (url: string) => Promise<ExecResult>;
};

const snapshotPathOf = (opts: SnapshotOptions): string => {
  const params: string[] = [];
  if (opts.sinceSeq !== undefined && opts.sinceSeq !== null) {
    params.push(`sinceSeq=${encodeURIComponent(String(opts.sinceSeq))}`);
  }
  if (opts.statsRange !== 'all') {
    params.push(`statsSince=${encodeURIComponent(opts.statsRange)}`);
  }
  return params.length > 0
    ? `/api/v1/snapshot?${params.join('&')}`
    : '/api/v1/snapshot';
};

export const createDashboardRepository = (
  execTarget: ExecFn,
  openUrl: OpenUrlFn,
  client?: GenbaClient,
): DashboardRepository => {
  const runGenba = (args: readonly string[], timeout = DEFAULT_TIMEOUT_MS) =>
    execTarget('gc', args, timeout);

  return {
    runGenba,
    getChecks: () =>
      runGenba(['pr', 'checks', '--json'], CHECKS_TIMEOUT_MS).catch(() => null),
    getInbox: () => runGenba(['order', 'inbox', '--json']).catch(() => null),
    syncPrs: () =>
      runGenba(['pr', 'sync', '--json'], PR_SYNC_TIMEOUT_MS).catch(() => null),
    getSnapshot: async (opts) => {
      if (!client?.connected) {
        return {
          code: 2,
          stdout: '',
          stderr: 'Factory tunnel not connected',
        };
      }
      const snap = await client.send(snapshotPathOf(opts));
      if (!snap.ok) {
        return {
          code: snap.recoverable ? 2 : 1,
          stdout: '',
          stderr: snap.reason,
        };
      }
      const parsed = parseJson<Record<string, unknown>>(snap.body);
      if (!parsed || parsed.unchanged === true) {
        return { code: 0, stdout: snap.body, stderr: '' };
      }
      const [inboxRes, serverRes] = await Promise.all([
        runGenba(['order', 'inbox', '--json']).catch(() => null),
        runGenba(['server', 'status', '--json']).catch(() => null),
      ]);
      const inbox =
        inboxRes && inboxRes.code === 0 ? parseJson(inboxRes.stdout) : null;
      const serverHost =
        serverRes && serverRes.code === 0
          ? parseServerHost(serverRes.stdout)
          : null;
      const host =
        typeof parsed.host === 'string' && parsed.host.trim().length > 0
          ? parsed.host
          : serverHost;
      return {
        code: 0,
        stdout: JSON.stringify({
          ...parsed,
          inbox,
          ...(host !== null ? { host } : {}),
        }),
        stderr: '',
      };
    },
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
