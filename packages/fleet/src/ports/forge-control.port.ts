export type ForgeRefreshOptions = {
  forceRefresh?: boolean;
};

export type ForgeInboxIssue = {
  repoKey: string;
  issueNumber: number;
  issueUrl: string;
  slug: string;
  state: string;
  title?: string;
  line?: string;
  priority?: string;
  parentSlug?: string | null;
  planId?: string | null;
  host?: string | null;
  status?: string | null;
  error?: string | null;
  body?: string | null;
};

export type ForgeOpenPr = {
  repoKey: string;
  number: number;
  url: string;
  title: string;
  state: 'open' | 'closed' | 'merged';
  isDraft: boolean;
  mergeable: 'mergeable' | 'conflicting' | 'unknown';
  headBranch: string;
  baseBranch: string;
  updatedAt: string;
  orderSlug: string | null;
  orderStatus: string | null;
};

export type ForgeCheckState =
  'passing' | 'failing' | 'pending' | 'none' | 'unknown';

export type ForgeCheckSummary = {
  repoKey: string;
  slug: string;
  prNumber?: number;
  state: ForgeCheckState;
};

export type ClaimIssueInput = {
  repoKey: string;
  issueNumber: number;
  host: string;
  planId?: string | null;
  lockRef: string;
};

export type ClaimOutcome =
  | { status: 'acquired'; warnings: string[] }
  | { status: 'already_locked'; lockRef: string };

export type UnlockIssueInput = {
  repoKey: string;
  issueNumber: number;
  lockRef: string;
};

export type RebasePrInput = {
  repoKey: string;
  slug: string;
  prNumber: number;
};

export type RebaseOutcome = {
  status: 'rebased' | 'up_to_date' | 'conflicted' | 'failed';
  reason?: string;
};

export type ForgeControlPort = {
  listInbox(
    repoKey: string,
    opts?: ForgeRefreshOptions,
  ): Promise<readonly ForgeInboxIssue[]>;
  listOpenPrs(
    repoKey: string,
    opts?: ForgeRefreshOptions,
  ): Promise<readonly ForgeOpenPr[]>;
  getChecks(
    repoKey: string,
    opts?: ForgeRefreshOptions,
  ): Promise<readonly ForgeCheckSummary[]>;
  rebasePr(input: RebasePrInput): Promise<RebaseOutcome>;
  claimAndLabel(input: ClaimIssueInput): Promise<ClaimOutcome>;
  unlockClaim(input: UnlockIssueInput): Promise<{ warnings: string[] }>;
};
