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

const LOCK_REF_PREFIX = 'refs/genba/locks/';
const LOCK_CONFLICT_RE =
  /\[rejected\]|non-fast-forward|fetch first|already exists|cannot lock ref|stale info/i;
const MISSING_REMOTE_REF_RE = /remote ref does not exist/i;

export type RemoteLockOutcome = 'acquired' | 'already_locked';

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
  getLocalRemoteUrl?: () => Promise<string | null>;
  acquireRemoteLock?: (refName: string) => Promise<RemoteLockOutcome>;
  releaseRemoteLock?: (refName: string) => Promise<void>;
  setIssueLabels?: (opts: {
    issueNumber: number;
    add: readonly string[];
    remove: readonly string[];
    remoteUrl?: string | null;
  }) => Promise<string[]>;
};

const normalizeLockRef = (refName: string): string =>
  refName.startsWith(LOCK_REF_PREFIX)
    ? refName
    : `${LOCK_REF_PREFIX}${refName}`;

const isGitLabRemote = (remoteUrl: string | null | undefined): boolean =>
  typeof remoteUrl === 'string' && remoteUrl.toLowerCase().includes('gitlab');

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
  execLocal: ExecFn = execTarget,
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
    getLocalRemoteUrl: async () => {
      const res = await execLocal(
        'git',
        ['remote', 'get-url', 'origin'],
        DEFAULT_TIMEOUT_MS,
      ).catch(() => null);
      if (!res || res.code !== 0) return null;
      const url = res.stdout.trim();
      return url.length > 0 ? url : null;
    },
    acquireRemoteLock: async (refName) => {
      const fullRef = normalizeLockRef(refName);
      const head = await execLocal(
        'git',
        ['rev-parse', 'HEAD'],
        DEFAULT_TIMEOUT_MS,
      );
      if (head.code !== 0) {
        throw new Error(`git rev-parse failed: ${head.stderr.trim()}`);
      }
      const baseSha = head.stdout.trim();
      const token = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
      const commit = await execLocal(
        'git',
        [
          'commit-tree',
          `${baseSha}^{tree}`,
          '-p',
          baseSha,
          '-m',
          `genba-lock ${fullRef} ${token}`,
        ],
        DEFAULT_TIMEOUT_MS,
      );
      if (commit.code !== 0) {
        throw new Error(`git commit-tree failed: ${commit.stderr.trim()}`);
      }
      const lockSha = commit.stdout.trim();
      const push = await execLocal(
        'git',
        ['push', '--no-verify', 'origin', `${lockSha}:${fullRef}`],
        DEFAULT_TIMEOUT_MS,
      );
      if (push.code === 0) return 'acquired';
      const detail = `${push.stderr}${push.stdout}`.trim();
      if (LOCK_CONFLICT_RE.test(detail)) return 'already_locked';
      throw new Error(detail || `git push lock failed (exit ${push.code})`);
    },
    releaseRemoteLock: async (refName) => {
      const fullRef = normalizeLockRef(refName);
      const push = await execLocal(
        'git',
        ['push', '--no-verify', 'origin', `:${fullRef}`],
        DEFAULT_TIMEOUT_MS,
      );
      if (push.code === 0) return;
      const detail = `${push.stderr}${push.stdout}`.trim();
      if (MISSING_REMOTE_REF_RE.test(detail)) return;
      throw new Error(detail || `git push unlock failed (exit ${push.code})`);
    },
    setIssueLabels: async ({ issueNumber, add, remove, remoteUrl }) => {
      const warnings: string[] = [];
      const gitlab = isGitLabRemote(remoteUrl);
      if (gitlab) {
        const args = ['issue', 'update', String(issueNumber)];
        if (add.length > 0) args.push('--label', add.join(','));
        if (remove.length > 0) args.push('--unlabel', remove.join(','));
        const res = await execLocal('glab', args, DEFAULT_TIMEOUT_MS);
        if (res.code !== 0) {
          warnings.push(
            `glab issue update #${issueNumber} failed: ${`${res.stderr}${res.stdout}`.trim()}`,
          );
        }
        return warnings;
      }
      for (const name of add) {
        await execLocal(
          'gh',
          ['label', 'create', name, '--force'],
          DEFAULT_TIMEOUT_MS,
        ).catch(() => null);
      }
      const args = ['issue', 'edit', String(issueNumber)];
      if (add.length > 0) args.push('--add-label', add.join(','));
      if (remove.length > 0) args.push('--remove-label', remove.join(','));
      const res = await execLocal('gh', args, DEFAULT_TIMEOUT_MS);
      if (res.code !== 0) {
        warnings.push(
          `gh issue edit #${issueNumber} failed: ${`${res.stderr}${res.stdout}`.trim()}`,
        );
      }
      return warnings;
    },
  };
};
