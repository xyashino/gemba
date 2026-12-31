import { z } from 'zod';
import type { ProcessPort } from '@repo/os-kit/ports/process.port';
import { TITLE_LIMIT, composeBody, fitTitle, resolveMarkers } from './body.ts';
import {
  ARG_BYTES_LIMIT,
  bodyArgs,
  createdRefOf,
  parseForgeJson,
  runForgeCli,
  truncateDiff,
} from './cli.ts';
import type { AdapterOptions } from './cli.ts';
import {
  checkCliAuth,
  preparePrUpdate,
  upsertRemoteIssue,
} from './remote-ops.ts';
import type {
  CheckOutcome,
  ForgeIssue,
  ForgePrSummary,
  IssueLabel,
  PrCheck,
  PrDetails,
  PrFileStat,
  PrInfo,
  PrMergeable,
  PrOutcome,
  PublishPrSpec,
  RemoteForgeClient,
} from './types.ts';
import { ForgeError } from './types.ts';

const GLAB = 'glab';
const MR_URL = /https?:\/\/\S+\/-\/merge_requests\/(\d+)/;
// Newer GitLab versions print issues as work items.
const ISSUE_URL = /https?:\/\/\S+\/-\/(?:issues|work_items)\/(\d+)/;
const ISSUES_PER_PAGE = 100;
const DEFAULT_ISSUE_LIMIT = 100;
const DEFAULT_PR_LIMIT = 100;
const BODY_LIMIT = Math.min(1_000_000, ARG_BYTES_LIMIT);
// GitLab shows a draft as a `Draft:` title prefix; the client compares and writes titles without it.
const DRAFT_PREFIX = /^draft:\s*/i;
const DRAFT_TITLE = 'Draft: ';
// The prefix counts against GitLab's title limit.
const DRAFT_LIMIT = TITLE_LIMIT - DRAFT_TITLE.length;

const refShape = { iid: z.number().int().positive(), web_url: z.url() };
const openMrsSchema = z.array(
  z.object({
    ...refShape,
    draft: z.boolean(),
    title: z.string(),
    description: z.string().nullable(),
  }),
);
const issuesSchema = z.array(
  z.object({
    ...refShape,
    title: z.string(),
    description: z.string().nullable(),
  }),
);
const issueDetailsSchema = z.object({
  ...refShape,
  title: z.string(),
  description: z.string().nullable(),
  state: z.enum(['opened', 'closed']),
  labels: z.array(z.string()).default([]),
  updated_at: z.string().default(''),
});
const issueDetailsListSchema = z.array(issueDetailsSchema);
const mrSummarySchema = z.object({
  ...refShape,
  title: z.string(),
  state: z.enum(['opened', 'locked', 'merged', 'closed']),
  draft: z.boolean().default(false),
  has_conflicts: z.boolean().default(false),
  detailed_merge_status: z.string().nullish(),
  source_branch: z.string(),
  target_branch: z.string(),
  updated_at: z.string().default(''),
});
const mrSummaryListSchema = z.array(mrSummarySchema);
const mrStateSchema = z.object({
  state: z.enum(['opened', 'locked', 'merged', 'closed']),
});
const mrInfoSchema = z.object({
  web_url: z.url(),
  state: z.enum(['opened', 'locked', 'merged', 'closed']),
  source_branch: z.string(),
  target_branch: z.string(),
  sha: z.string(),
  has_conflicts: z.boolean(),
  detailed_merge_status: z.string().nullish(),
});
const mrDetailsSchema = z.object({
  iid: z.number().int().positive(),
  web_url: z.url(),
  title: z.string(),
  description: z.string().nullable(),
  state: z.enum(['opened', 'locked', 'merged', 'closed']),
  draft: z.boolean(),
  source_branch: z.string(),
  target_branch: z.string(),
  has_conflicts: z.boolean(),
  detailed_merge_status: z.string().nullish(),
});
const mrPipelineSchema = z.object({
  head_pipeline: z.object({ id: z.number().int().positive() }).nullish(),
});
const jobsSchema = z.array(
  z.object({
    name: z.string(),
    status: z.string(),
    retried: z.boolean().nullish(),
  }),
);

const GLAB_ISSUE_STATE = { opened: 'open', closed: 'closed' } as const;

// `locked` is GitLab's short-lived state while a merge is running.
const MR_STATUS = {
  opened: 'open',
  locked: 'open',
  merged: 'merged',
  closed: 'closed',
} as const satisfies Record<string, PrOutcome>;

const UNKNOWN_MERGE_STATUSES = new Set([
  'checking',
  'unchecked',
  'cannot_be_merged_recheck',
]);

const mrMergeableOf = (
  hasConflicts: boolean,
  detailedStatus: string | null | undefined,
): PrMergeable => {
  if (hasConflicts || detailedStatus === 'conflict') return 'conflicting';
  if (detailedStatus && UNKNOWN_MERGE_STATUSES.has(detailedStatus)) {
    return 'unknown';
  }
  return 'mergeable';
};

const toForgeIssue = (
  item: z.infer<typeof issueDetailsSchema>,
): ForgeIssue => ({
  number: item.iid,
  url: item.web_url,
  title: item.title,
  body: item.description ?? '',
  state: GLAB_ISSUE_STATE[item.state],
  labels: item.labels,
  updatedAt: item.updated_at,
});

const toForgePrSummary = (
  item: z.infer<typeof mrSummarySchema>,
): ForgePrSummary => ({
  number: item.iid,
  url: item.web_url,
  title: item.title,
  state: MR_STATUS[item.state],
  isDraft: item.draft,
  mergeable: mrMergeableOf(item.has_conflicts, item.detailed_merge_status),
  headBranch: item.source_branch,
  baseBranch: item.target_branch,
  updatedAt: item.updated_at,
});

const bareTitle = (title: string): string => title.replace(DRAFT_PREFIX, '');

const parseUnifiedDiffStats = (
  diff: string,
): { files: PrFileStat[]; additions: number; deletions: number } => {
  const files: PrFileStat[] = [];
  let current: PrFileStat | null = null;
  let oldPath: string | null = null;
  let inHunk = false;
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) {
      current = null;
      oldPath = null;
      inHunk = false;
      continue;
    }
    if (!inHunk && line.startsWith('--- ')) {
      const path = line.slice(4);
      oldPath = path === '/dev/null' ? null : path.replace(/^a\//, '');
      continue;
    }
    if (!inHunk && line.startsWith('+++ ')) {
      const raw = line.slice(4);
      const path = raw === '/dev/null' ? oldPath : raw.replace(/^b\//, '');
      if (path !== null) {
        current = { path, additions: 0, deletions: 0 };
        files.push(current);
      }
      continue;
    }
    if (line.startsWith('@@ ')) {
      inHunk = true;
      continue;
    }
    if (inHunk && current !== null) {
      if (line.startsWith('+')) current.additions += 1;
      else if (line.startsWith('-')) current.deletions += 1;
    }
  }
  return {
    files,
    additions: files.reduce((sum, file) => sum + file.additions, 0),
    deletions: files.reduce((sum, file) => sum + file.deletions, 0),
  };
};

// A skipped job never ran, so it is not a check.
const checkOf = ({
  name,
  status,
}: z.infer<typeof jobsSchema>[number]): PrCheck | null => {
  if (status === 'skipped') return null;
  const outcome: CheckOutcome =
    status === 'success'
      ? 'passing'
      : status === 'failed' || status === 'canceled'
        ? 'failing'
        : 'pending';
  return { name, outcome };
};

export const createGlabClient = (
  process: ProcessPort,
  { host, redact, markers: markerConfig }: AdapterOptions = {},
): RemoteForgeClient => {
  const markers = resolveMarkers(markerConfig);
  const glab = (args: readonly string[], cwd: string): Promise<string> =>
    runForgeCli(process, GLAB, args, cwd, redact);
  const openMrOf = async ({ cwd, branch }: PublishPrSpec) => {
    const stdout = await glab(
      ['mr', 'list', '--source-branch', branch, '--output', 'json'],
      cwd,
    );
    return parseForgeJson(openMrsSchema, stdout, 'glab mr list')[0];
  };
  const issueOf = async (cwd: string, marker: string) => {
    for (let page = 1; ; page += 1) {
      const stdout = await glab(
        [
          'issue',
          'list',
          '--output',
          'json',
          '--page',
          String(page),
          '--per-page',
          String(ISSUES_PER_PAGE),
        ],
        cwd,
      );
      const issues = parseForgeJson(issuesSchema, stdout, 'glab issue list');
      const found = issues.find((issue) => issue.description?.includes(marker));
      if (found !== undefined || issues.length < ISSUES_PER_PAGE) return found;
    }
  };
  const pipelineJobsOf = async (cwd: string, pipelineId: number) => {
    const jobs: z.infer<typeof jobsSchema> = [];
    for (let page = 1; ; page += 1) {
      const stdout = await glab(
        [
          'api',
          `projects/:id/pipelines/${pipelineId}/jobs?per_page=${ISSUES_PER_PAGE}&page=${page}`,
        ],
        cwd,
      );
      const batch = parseForgeJson(jobsSchema, stdout, 'glab api');
      jobs.push(...batch);
      if (batch.length < ISSUES_PER_PAGE) return jobs;
    }
  };
  const ensureLabelResult = (cwd: string, label: IssueLabel) =>
    process.run(
      GLAB,
      [
        'label',
        'create',
        '--name',
        label.name,
        '--color',
        `#${label.color}`,
        ...(label.description ? ['--description', label.description] : []),
      ],
      cwd,
    );
  const ensureLabel = async (cwd: string, label: IssueLabel): Promise<void> => {
    await ensureLabelResult(cwd, label);
  };
  const updateLabels = async (
    kind: 'mr' | 'issue',
    cwd: string,
    id: string,
    labels: readonly IssueLabel[],
    removeLabels: readonly string[],
  ): Promise<string[]> => {
    if (labels.length === 0 && removeLabels.length === 0) return [];
    for (const label of labels) {
      await ensureLabel(cwd, label);
    }
    try {
      await glab(
        [
          kind,
          'update',
          id,
          ...labels.flatMap((label) => ['--label', label.name]),
          ...removeLabels.flatMap((name) => ['--unlabel', name]),
          '--yes',
        ],
        cwd,
      );
      return [];
    } catch (error) {
      if (!(error instanceof ForgeError)) throw error;
      return [`labels not updated: ${error.message}`];
    }
  };
  const updateMrLabels = (
    cwd: string,
    id: string,
    labels: readonly IssueLabel[],
    removeLabels: readonly string[],
  ): Promise<string[]> => updateLabels('mr', cwd, id, labels, removeLabels);
  return {
    publishPr: async (spec) => {
      const {
        cwd,
        branch,
        baseBranch,
        title,
        body,
        draft,
        wipTitle,
        preserveTitle = false,
        labels = [],
        removeLabels = [],
      } = spec;
      const open = await openMrOf(spec);
      const wanted = fitTitle(title, draft ? DRAFT_LIMIT : TITLE_LIMIT);
      if (open === undefined) {
        const composed = composeBody({
          existing: null,
          body,
          title: wanted,
          limit: BODY_LIMIT,
          markers,
        });
        const stdout = await glab(
          [
            'mr',
            'create',
            '--source-branch',
            branch,
            '--target-branch',
            baseBranch,
            '--title',
            wanted,
            ...bodyArgs('--description', composed.body),
            '--yes',
            ...(draft ? ['--draft'] : []),
          ],
          cwd,
        );
        const created = createdRefOf(stdout, MR_URL, 'glab mr create');
        const labelWarnings = await updateMrLabels(
          cwd,
          String(created.number),
          labels,
          [],
        );
        return {
          ...created,
          warnings: [...composed.warnings, ...labelWarnings],
        };
      }
      const next = preparePrUpdate({
        existing: { title: open.title, body: open.description },
        body,
        title,
        titleLimit: draft ? DRAFT_LIMIT : TITLE_LIMIT,
        wipTitle,
        preserveTitle,
        bare: bareTitle,
        limit: BODY_LIMIT,
        markers,
      });
      const draftArgs =
        open.draft === draft ? [] : [draft ? '--draft' : '--ready'];
      // GitLab reads the draft state from the title, so a title without the prefix would mark the MR ready.
      const shown = draft
        ? `${DRAFT_TITLE}${fitTitle(next.title, DRAFT_LIMIT)}`
        : next.title;
      const titleArgs =
        preserveTitle && open.draft === draft ? [] : ['--title', shown];
      await glab(
        [
          'mr',
          'update',
          String(open.iid),
          '--target-branch',
          baseBranch,
          ...titleArgs,
          ...bodyArgs('--description', next.body),
          '--yes',
          ...draftArgs,
        ],
        cwd,
      );
      const labelWarnings = await updateMrLabels(
        cwd,
        String(open.iid),
        labels,
        removeLabels,
      );
      return {
        url: open.web_url,
        number: open.iid,
        warnings: [...next.warnings, ...labelWarnings],
      };
    },
    upsertIssue: (spec) =>
      upsertRemoteIssue(spec, {
        limit: BODY_LIMIT,
        markers,
        findIssue: async (cwd, marker) => {
          const found = await issueOf(cwd, marker);
          return found === undefined
            ? undefined
            : {
                number: found.iid,
                url: found.web_url,
                title: found.title,
                body: found.description,
              };
        },
        ensureLabel,
        updateIssue: (cwd, issue, next) =>
          glab(
            [
              'issue',
              'update',
              String(issue.number),
              '--title',
              next.title,
              ...bodyArgs('--description', next.body),
            ],
            cwd,
          ),
        createIssue: async (cwd, next) => {
          const created = await glab(
            [
              'issue',
              'create',
              ...next.labels.flatMap((label) => ['--label', label.name]),
              '--title',
              next.title,
              ...bodyArgs('--description', next.body),
              '--yes',
            ],
            cwd,
          );
          return createdRefOf(created, ISSUE_URL, 'glab issue create');
        },
      }),
    listIssues: async (cwd, options = {}): Promise<ForgeIssue[]> => {
      const state = options.state ?? 'open';
      const limit = options.limit ?? DEFAULT_ISSUE_LIMIT;
      if (limit <= 0) return [];
      const results: ForgeIssue[] = [];
      const perPage = Math.min(ISSUES_PER_PAGE, limit);
      const stateArgs =
        state === 'closed' ? ['--closed'] : state === 'all' ? ['--all'] : [];
      for (let page = 1; results.length < limit; page += 1) {
        const stdout = await glab(
          [
            'issue',
            'list',
            ...stateArgs,
            ...(options.label ? ['--label', options.label] : []),
            '--output',
            'json',
            '--page',
            String(page),
            '--per-page',
            String(perPage),
          ],
          cwd,
        );
        const batch = parseForgeJson(
          issueDetailsListSchema,
          stdout,
          'glab issue list',
        );
        for (const item of batch) {
          results.push(toForgeIssue(item));
          if (results.length >= limit) break;
        }
        if (batch.length < perPage) break;
      }
      return results;
    },
    getIssue: async (cwd, issueNumber): Promise<ForgeIssue> => {
      const stdout = await glab(
        ['issue', 'view', String(issueNumber), '--output', 'json'],
        cwd,
      );
      return toForgeIssue(
        parseForgeJson(issueDetailsSchema, stdout, 'glab issue view'),
      );
    },
    createIssue: async ({ cwd, title, body, labels = [] }) => {
      const warnings: string[] = [];
      for (const label of labels) {
        const res = await ensureLabelResult(cwd, label);
        if (res.exitCode !== 0) {
          const detail = res.stderr.trim();
          warnings.push(
            `label "${label.name}" not created: ${redact ? redact(detail) : detail}`,
          );
        }
      }
      const stdout = await glab(
        [
          'issue',
          'create',
          ...labels.flatMap((label) => ['--label', label.name]),
          '--title',
          fitTitle(title),
          ...bodyArgs('--description', body),
          '--yes',
        ],
        cwd,
      );
      const created = createdRefOf(stdout, ISSUE_URL, 'glab issue create');
      return { ...created, warnings };
    },
    closeIssue: async (cwd, issueNumber): Promise<void> => {
      try {
        await glab(['issue', 'close', String(issueNumber)], cwd);
      } catch (error) {
        if (
          error instanceof ForgeError &&
          /already\s+(?:been\s+)?closed/i.test(error.message)
        ) {
          return;
        }
        throw error;
      }
    },
    commentIssue: async (cwd, issueNumber, body): Promise<void> => {
      await glab(
        ['issue', 'note', String(issueNumber), '--message', body],
        cwd,
      );
    },
    setIssueLabels: ({ cwd, issueNumber, add = [], remove = [] }) =>
      updateLabels('issue', cwd, String(issueNumber), add, remove),
    listPrs: async (cwd, options = {}): Promise<ForgePrSummary[]> => {
      const state = options.state ?? 'open';
      const limit = options.limit ?? DEFAULT_PR_LIMIT;
      if (limit <= 0) return [];
      const results: ForgePrSummary[] = [];
      const perPage = Math.min(ISSUES_PER_PAGE, limit);
      const stateArgs =
        state === 'closed'
          ? ['--closed']
          : state === 'merged'
            ? ['--merged']
            : state === 'all'
              ? ['--all']
              : [];
      for (let page = 1; results.length < limit; page += 1) {
        const stdout = await glab(
          [
            'mr',
            'list',
            ...stateArgs,
            ...(options.baseBranch
              ? ['--target-branch', options.baseBranch]
              : []),
            '--output',
            'json',
            '--page',
            String(page),
            '--per-page',
            String(perPage),
          ],
          cwd,
        );
        const batch = parseForgeJson(
          mrSummaryListSchema,
          stdout,
          'glab mr list',
        );
        for (const item of batch) {
          results.push(toForgePrSummary(item));
          if (results.length >= limit) break;
        }
        if (batch.length < perPage) break;
      }
      return results;
    },
    closePr: async (cwd, prNumber, options): Promise<void> => {
      const id = String(prNumber);
      const comment = options?.comment?.trim();
      if (comment) {
        await glab(['mr', 'note', id, '--message', comment], cwd);
      }
      await glab(['mr', 'close', id], cwd);
    },
    setPrDraft: async (cwd, prNumber, isDraft): Promise<void> => {
      await glab(
        [
          'mr',
          'update',
          String(prNumber),
          isDraft ? '--draft' : '--ready',
          '--yes',
        ],
        cwd,
      );
    },
    getPrStatus: async (cwd, prNumber) => {
      const stdout = await glab(
        ['mr', 'view', String(prNumber), '--output', 'json'],
        cwd,
      );
      const { state } = parseForgeJson(mrStateSchema, stdout, 'glab mr view');
      return MR_STATUS[state];
    },
    getPrInfo: async (cwd, prNumber): Promise<PrInfo> => {
      const stdout = await glab(
        ['mr', 'view', String(prNumber), '--output', 'json'],
        cwd,
      );
      const data = parseForgeJson(mrInfoSchema, stdout, 'glab mr view');
      return {
        number: prNumber,
        url: data.web_url,
        state: MR_STATUS[data.state],
        headBranch: data.source_branch,
        baseBranch: data.target_branch,
        headSha: data.sha,
        mergeable: mrMergeableOf(
          data.has_conflicts,
          data.detailed_merge_status,
        ),
      };
    },
    getPrDetails: async (cwd, prNumber): Promise<PrDetails> => {
      const id = String(prNumber);
      const stdout = await glab(['mr', 'view', id, '--output', 'json'], cwd);
      const data = parseForgeJson(mrDetailsSchema, stdout, 'glab mr view');
      const rawDiff = await glab(['mr', 'diff', id, '--color', 'never'], cwd);
      const stats = parseUnifiedDiffStats(rawDiff);
      const { diff, diffTruncated } = truncateDiff(rawDiff);
      return {
        number: data.iid,
        url: data.web_url,
        title: data.title,
        body: data.description ?? '',
        state: MR_STATUS[data.state],
        isDraft: data.draft,
        mergeable: mrMergeableOf(
          data.has_conflicts,
          data.detailed_merge_status,
        ),
        headBranch: data.source_branch,
        baseBranch: data.target_branch,
        additions: stats.additions,
        deletions: stats.deletions,
        files: stats.files,
        diff,
        diffTruncated,
      };
    },
    mergePr: async (cwd, prNumber, options): Promise<void> => {
      const method = options?.method ?? 'squash';
      const deleteBranch = options?.deleteBranch ?? true;
      await glab(
        [
          'mr',
          'merge',
          String(prNumber),
          ...(method === 'squash' ? ['--squash'] : []),
          ...(method === 'rebase' ? ['--rebase'] : []),
          ...(deleteBranch ? ['--remove-source-branch'] : []),
          '--yes',
        ],
        cwd,
      );
    },
    getPrChecks: async (cwd, prNumber) => {
      const stdout = await glab(
        ['mr', 'view', String(prNumber), '--output', 'json'],
        cwd,
      );
      const { head_pipeline: pipeline } = parseForgeJson(
        mrPipelineSchema,
        stdout,
        'glab mr view',
      );
      if (!pipeline) return [];
      const jobs = await pipelineJobsOf(cwd, pipeline.id);
      // A retried job keeps its failed attempt in the list; the newest attempt decides.
      return jobs
        .filter((job) => job.retried !== true)
        .flatMap((job) => {
          const check = checkOf(job);
          return check === null ? [] : [check];
        });
    },
    checkAuth: (cwd) => checkCliAuth(process, GLAB, host, cwd),
  };
};
