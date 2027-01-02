import type { RebaseOutcome } from '@repo/fleet/ports/forge-control.port';
import type { ForgeClient, RemoteLockOutcome } from '@repo/forge/types';

export const DEFAULT_CACHE_TTL_MS = 30_000;
export const DEFAULT_ORDER_LABEL = 'genba:order';

export type CacheKind = 'inbox' | 'openPrs' | 'checks';

export type RepoBinding = {
  repoKey: string;
  repoPath: string;
  remoteUrl?: string | null;
  orderLabel?: string;
  baseBranch?: string;
};

export type ForgePort = Pick<
  ForgeClient,
  'listIssues' | 'getIssue' | 'setIssueLabels' | 'listPrs' | 'getPrChecks'
>;

export type RebaseRunnerInput = {
  repoPath: string;
  slug: string;
  prNumber: number;
};

export type RebaseRunnerPort = {
  runRebase(input: RebaseRunnerInput): Promise<RebaseOutcome>;
};

export type ForgeControlDeps = {
  resolveRepo(repoKey: string): RepoBinding | null;
  createForgeForRepo?(binding: RepoBinding): ForgePort;
  acquireLock?(repoPath: string, lockRef: string): Promise<RemoteLockOutcome>;
  releaseLock?(repoPath: string, lockRef: string): Promise<void>;
  rebaseRunner: RebaseRunnerPort;
  cacheTtlMs?: number;
  now?: () => number;
};

export class UnknownRepoError extends Error {
  readonly repoKey: string;

  constructor(repoKey: string) {
    super(`unknown repoKey: ${repoKey}`);
    this.name = 'UnknownRepoError';
    this.repoKey = repoKey;
  }
}
