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
import {
  LOCAL_MACHINE_ID,
  type MergeMethod,
  type SnapshotOptions,
} from '../domain/models.ts';
import type { GembaClient } from './gemba-client.ts';
import { parseJson, parseServerHost } from './mappers.ts';

export type DashboardRepository = {
  runGemba: (args: readonly string[], timeout?: number) => Promise<ExecResult>;
  getChecks: () => Promise<ExecResult | null>;
  getInbox: () => Promise<ExecResult | null>;
  getOpenPrs: () => Promise<ExecResult | null>;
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
  client?: GembaClient,
): DashboardRepository => {
  const runGemba = (args: readonly string[], timeout = DEFAULT_TIMEOUT_MS) =>
    execTarget('gc', args, timeout);

  return {
    runGemba,
    getChecks: () =>
      runGemba(['pr', 'checks', '--json'], CHECKS_TIMEOUT_MS).catch(() => null),
    getInbox: () => runGemba(['order', 'inbox', '--json']).catch(() => null),
    getOpenPrs: () =>
      runGemba(['pr', 'list', '--state', 'open', '--json']).catch(() => null),
    syncPrs: () =>
      runGemba(['pr', 'sync', '--json'], PR_SYNC_TIMEOUT_MS).catch(() => null),
    getSnapshot: async (opts) => {
      const isConnected = opts.machineId
        ? Boolean(
            client?.connectedFor
              ? client.connectedFor(opts.machineId)
              : client?.connected,
          )
        : Boolean(client?.connected);
      if (!isConnected || !client) {
        return {
          code: 2,
          stdout: '',
          stderr: 'Factory tunnel not connected',
        };
      }
      const snap = await client.send(snapshotPathOf(opts), {}, opts.machineId);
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
      const isLocal = opts.machineId === LOCAL_MACHINE_ID;
      if (!isLocal) {
        return { code: 0, stdout: snap.body, stderr: '' };
      }
      const [inboxRes, serverRes] = await Promise.all([
        runGemba(['order', 'inbox', '--json']).catch(() => null),
        runGemba(['server', 'status', '--json']).catch(() => null),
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
    getOrderDetail: (slug) => runGemba(['order', 'show', slug, '--json']),
    getPrView: (slug) =>
      runGemba(['pr', 'view', slug, '--json'], PR_ACTION_TIMEOUT_MS),
    mergePr: (slug, method) =>
      runGemba(
        ['pr', 'merge', slug, '--method', method, '--json'],
        PR_ACTION_TIMEOUT_MS,
      ),
    rebasePr: (slug) =>
      runGemba(['pr', 'rebase', slug, '--json'], PR_REBASE_TIMEOUT_MS),
    pullRepo: () => execTarget('git', ['pull', '--ff-only'], PULL_TIMEOUT_MS),
    openUrl,
  };
};
