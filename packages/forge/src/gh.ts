import { z } from 'zod';
import type { ProcessPort } from '@repo/os-kit/ports/process.port';
import { composeBody, fitTitle, resolveMarkers } from './body.ts';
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
  IssueLabel,
  PrCheck,
  PrDetails,
  PrInfo,
  PrMergeMethod,
  PrMergeable,
  PrOutcome,
  PublishPrSpec,
  RemoteForgeClient,
} from './types.ts';
import { ForgeError } from './types.ts';

const GH = 'gh';
const PR_URL = /https:\/\/\S+\/pull\/(\d+)/;
const ISSUE_URL = /https:\/\/\S+\/issues\/(\d+)/;
const ISSUE_SCAN_LIMIT = '1000';
const STACKS_PER_PAGE = 100;
const BODY_LIMIT = Math.min(65_536, ARG_BYTES_LIMIT);
const PASSING_CONCLUSIONS = ['SUCCESS', 'NEUTRAL', 'SKIPPED'];
const PENDING_STATES = ['PENDING', 'EXPECTED'];
const PR_STATUS = { OPEN: 'open', MERGED: 'merged', CLOSED: 'closed' } as const;
const PR_MERGEABLE = {
  MERGEABLE: 'mergeable',
  CONFLICTING: 'conflicting',
  UNKNOWN: 'unknown',
} as const satisfies Record<string, PrMergeable>;
const MERGE_FLAG = {
  merge: '--merge',
  squash: '--squash',
  rebase: '--rebase',
} as const satisfies Record<PrMergeMethod, string>;

const refShape = { number: z.number().int().positive(), url: z.url() };
const openPrsSchema = z.array(
  z.object({
    ...refShape,
    isDraft: z.boolean(),
    title: z.string(),
    body: z.string().nullable(),
  }),
);
const issuesSchema = z.array(
  z.object({
    ...refShape,
    title: z.string(),
    body: z.string().nullable(),
  }),
);
const prStateSchema = z.object({
  state: z.enum(['OPEN', 'MERGED', 'CLOSED']),
});
const prInfoSchema = z.object({
  state: z.enum(['OPEN', 'MERGED', 'CLOSED']),
  headRefName: z.string(),
  baseRefName: z.string(),
  headRefOid: z.string(),
  mergeable: z.enum(['MERGEABLE', 'CONFLICTING', 'UNKNOWN']),
  url: z.url(),
});
const prDetailsSchema = z.object({
  number: z.number().int().positive(),
  url: z.url(),
  title: z.string(),
  body: z.string().nullable(),
  state: z.enum(['OPEN', 'MERGED', 'CLOSED']),
  isDraft: z.boolean(),
  mergeable: z.enum(['MERGEABLE', 'CONFLICTING', 'UNKNOWN']),
  headRefName: z.string(),
  baseRefName: z.string(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  files: z.array(
    z.object({
      path: z.string(),
      additions: z.number().int().nonnegative(),
      deletions: z.number().int().nonnegative(),
    }),
  ),
});
const stackSchema = z.object({
  number: z.number().int().positive(),
  open: z.boolean(),
  pull_requests: z.array(
    z.object({
      number: z.number().int().positive(),
    }),
  ),
});
const stacksSchema = z.array(stackSchema);
const rollupSchema = z.object({
  statusCheckRollup: z.array(
    z.discriminatedUnion('__typename', [
      z.object({
        __typename: z.literal('CheckRun'),
        name: z.string(),
        status: z.string(),
        conclusion: z.string(),
      }),
      z.object({
        __typename: z.literal('StatusContext'),
        context: z.string(),
        state: z.string(),
      }),
    ]),
  ),
});

type RollupItem = z.infer<typeof rollupSchema>['statusCheckRollup'][number];

// Omitting the field keeps the forge's current body.
const bodyField = (body: string | null): Record<string, string> =>
  body === null ? {} : { body };

const outcomeOf = (item: RollupItem): CheckOutcome => {
  if (item.__typename === 'CheckRun') {
    if (item.status !== 'COMPLETED') return 'pending';
    return PASSING_CONCLUSIONS.includes(item.conclusion)
      ? 'passing'
      : 'failing';
  }
  if (PENDING_STATES.includes(item.state)) return 'pending';
  return item.state === 'SUCCESS' ? 'passing' : 'failing';
};

const checkOf = (item: RollupItem): PrCheck => ({
  name: item.__typename === 'CheckRun' ? item.name : item.context,
  outcome: outcomeOf(item),
});

export const createGhClient = (
  process: ProcessPort,
  { host, redact, markers: markerConfig }: AdapterOptions = {},
): RemoteForgeClient => {
  const markers = resolveMarkers(markerConfig);
  const gh = (args: readonly string[], cwd: string): Promise<string> =>
    runForgeCli(process, GH, args, cwd, redact);
  // `gh pr edit` and `gh issue edit` of older releases query Projects (classic) and fail.
  const patch = (
    cwd: string,
    resource: string,
    fields: Record<string, string>,
  ): Promise<string> =>
    gh(
      [
        'api',
        `repos/{owner}/{repo}/${resource}`,
        '--method',
        'PATCH',
        ...(host ? ['--hostname', host] : []),
        ...Object.entries(fields).flatMap(([key, value]) => [
          '--raw-field',
          `${key}=${value}`,
        ]),
      ],
      cwd,
    );
  // `pr view <branch>` would also match a merged or closed PR, so only open ones are listed.
  const openPrOf = async ({ cwd, branch }: PublishPrSpec) => {
    const stdout = await gh(
      [
        'pr',
        'list',
        '--head',
        branch,
        '--state',
        'open',
        '--json',
        'number,url,isDraft,title,body',
        '--limit',
        '1',
      ],
      cwd,
    );
    return parseForgeJson(openPrsSchema, stdout, 'gh pr list')[0];
  };
  const ensureLabel = async (cwd: string, label: IssueLabel): Promise<void> => {
    await process.run(
      GH,
      [
        'label',
        'create',
        label.name,
        '--color',
        label.color,
        ...(label.description ? ['--description', label.description] : []),
      ],
      cwd,
    );
  };
  const applyPrLabels = async (
    cwd: string,
    id: string,
    labels: readonly IssueLabel[],
  ): Promise<string[]> => {
    if (labels.length === 0) return [];
    for (const label of labels) {
      await ensureLabel(cwd, label);
    }
    try {
      await gh(
        [
          'api',
          `repos/{owner}/{repo}/issues/${id}/labels`,
          '--method',
          'POST',
          ...(host ? ['--hostname', host] : []),
          ...labels.flatMap((label) => ['-f', `labels[]=${label.name}`]),
        ],
        cwd,
      );
      return [];
    } catch (error) {
      if (!(error instanceof ForgeError)) throw error;
      return [`labels not applied: ${error.message}`];
    }
  };
  const removePrLabels = async (
    cwd: string,
    id: string,
    removeLabels: readonly string[],
  ): Promise<string[]> => {
    const warnings: string[] = [];
    for (const name of removeLabels) {
      try {
        await gh(
          [
            'api',
            `repos/{owner}/{repo}/issues/${id}/labels/${encodeURIComponent(name)}`,
            '--method',
            'DELETE',
            ...(host ? ['--hostname', host] : []),
          ],
          cwd,
        );
      } catch (error) {
        if (!(error instanceof ForgeError)) throw error;
        if (!/\b404\b/.test(error.message)) {
          warnings.push(`label "${name}" not removed: ${error.message}`);
        }
      }
    }
    return warnings;
  };
  const listOpenStacks = async (cwd: string) => {
    const openStacks: z.infer<typeof stacksSchema> = [];
    for (let page = 1; ; page += 1) {
      const stdout = await gh(
        [
          'api',
          `repos/{owner}/{repo}/stacks?per_page=${STACKS_PER_PAGE}&page=${page}`,
          ...(host ? ['--hostname', host] : []),
        ],
        cwd,
      );
      const batch = parseForgeJson(stacksSchema, stdout, 'gh api');
      openStacks.push(...batch.filter((stack) => stack.open));
      if (batch.length < STACKS_PER_PAGE) return openStacks;
    }
  };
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
      const open = await openPrOf(spec);
      if (open === undefined) {
        const next = fitTitle(title);
        const composed = composeBody({
          existing: null,
          body,
          title: next,
          limit: BODY_LIMIT,
          markers,
        });
        const stdout = await gh(
          [
            'pr',
            'create',
            '--base',
            baseBranch,
            '--head',
            branch,
            '--title',
            next,
            ...bodyArgs('--body', composed.body),
            ...(draft ? ['--draft'] : []),
          ],
          cwd,
        );
        const created = createdRefOf(stdout, PR_URL, 'gh pr create');
        const labelWarnings = await applyPrLabels(
          cwd,
          String(created.number),
          labels,
        );
        return {
          ...created,
          warnings: [...composed.warnings, ...labelWarnings],
        };
      }
      const next = preparePrUpdate({
        existing: open,
        body,
        title,
        wipTitle,
        preserveTitle,
        limit: BODY_LIMIT,
        markers,
      });
      const id = String(open.number);
      await patch(cwd, `pulls/${id}`, {
        base: baseBranch,
        ...(preserveTitle ? {} : { title: next.title }),
        ...bodyField(next.body),
      });
      if (open.isDraft !== draft) {
        await gh(['pr', 'ready', id, ...(draft ? ['--undo'] : [])], cwd);
      }
      const labelWarnings = [
        ...(await applyPrLabels(cwd, id, labels)),
        ...(await removePrLabels(cwd, id, removeLabels)),
      ];
      return {
        url: open.url,
        number: open.number,
        warnings: [...next.warnings, ...labelWarnings],
      };
    },
    upsertIssue: (spec) =>
      upsertRemoteIssue(spec, {
        limit: BODY_LIMIT,
        markers,
        findIssue: async (cwd, marker) => {
          const stdout = await gh(
            [
              'issue',
              'list',
              '--state',
              'open',
              '--json',
              'number,url,title,body',
              '--limit',
              ISSUE_SCAN_LIMIT,
            ],
            cwd,
          );
          return parseForgeJson(issuesSchema, stdout, 'gh issue list').find(
            (issue) => issue.body?.includes(marker),
          );
        },
        ensureLabel,
        updateIssue: (cwd, issue, next) =>
          patch(cwd, `issues/${issue.number}`, {
            title: next.title,
            ...bodyField(next.body),
          }),
        createIssue: async (cwd, next) => {
          const created = await gh(
            [
              'issue',
              'create',
              ...next.labels.flatMap((label) => ['--label', label.name]),
              '--title',
              next.title,
              ...bodyArgs('--body', next.body),
            ],
            cwd,
          );
          return createdRefOf(created, ISSUE_URL, 'gh issue create');
        },
      }),
    ensurePrStack: async ({ cwd, parentPrNumber, childPrNumber }) => {
      try {
        const stacks = await listOpenStacks(cwd);
        const existing = stacks.find((stack) =>
          stack.pull_requests.some((pr) => pr.number === parentPrNumber),
        );
        if (existing !== undefined) {
          if (
            existing.pull_requests.some((pr) => pr.number === childPrNumber)
          ) {
            return { stackNumber: existing.number, warnings: [] };
          }
          await gh(
            [
              'api',
              `repos/{owner}/{repo}/stacks/${existing.number}/add`,
              '--method',
              'POST',
              ...(host ? ['--hostname', host] : []),
              '-F',
              `pull_requests[]=${childPrNumber}`,
            ],
            cwd,
          );
          return { stackNumber: existing.number, warnings: [] };
        }
        const stdout = await gh(
          [
            'api',
            'repos/{owner}/{repo}/stacks',
            '--method',
            'POST',
            ...(host ? ['--hostname', host] : []),
            '-F',
            `pull_requests[]=${parentPrNumber}`,
            '-F',
            `pull_requests[]=${childPrNumber}`,
          ],
          cwd,
        );
        const created = parseForgeJson(stackSchema, stdout, 'gh api');
        return { stackNumber: created.number, warnings: [] };
      } catch (error) {
        if (!(error instanceof ForgeError)) throw error;
        return { warnings: [`PR stack not updated: ${error.message}`] };
      }
    },
    getPrStatus: async (cwd, prNumber): Promise<PrOutcome> => {
      const stdout = await gh(
        ['pr', 'view', String(prNumber), '--json', 'state'],
        cwd,
      );
      const { state } = parseForgeJson(prStateSchema, stdout, 'gh pr view');
      return PR_STATUS[state];
    },
    getPrInfo: async (cwd, prNumber): Promise<PrInfo> => {
      const stdout = await gh(
        [
          'pr',
          'view',
          String(prNumber),
          '--json',
          'state,headRefName,baseRefName,headRefOid,mergeable,url',
        ],
        cwd,
      );
      const data = parseForgeJson(prInfoSchema, stdout, 'gh pr view');
      return {
        number: prNumber,
        url: data.url,
        state: PR_STATUS[data.state],
        headBranch: data.headRefName,
        baseBranch: data.baseRefName,
        headSha: data.headRefOid,
        mergeable: PR_MERGEABLE[data.mergeable],
      };
    },
    getPrDetails: async (cwd, prNumber): Promise<PrDetails> => {
      const id = String(prNumber);
      const stdout = await gh(
        [
          'pr',
          'view',
          id,
          '--json',
          'title,body,state,isDraft,mergeable,headRefName,baseRefName,additions,deletions,files,url,number',
        ],
        cwd,
      );
      const data = parseForgeJson(prDetailsSchema, stdout, 'gh pr view');
      const rawDiff = await gh(['pr', 'diff', id, '--color', 'never'], cwd);
      const { diff, diffTruncated } = truncateDiff(rawDiff);
      return {
        number: data.number,
        url: data.url,
        title: data.title,
        body: data.body ?? '',
        state: PR_STATUS[data.state],
        isDraft: data.isDraft,
        mergeable: PR_MERGEABLE[data.mergeable],
        headBranch: data.headRefName,
        baseBranch: data.baseRefName,
        additions: data.additions,
        deletions: data.deletions,
        files: data.files,
        diff,
        diffTruncated,
      };
    },
    mergePr: async (cwd, prNumber, options): Promise<void> => {
      const method = options?.method ?? 'squash';
      const deleteBranch = options?.deleteBranch ?? true;
      await gh(
        [
          'pr',
          'merge',
          String(prNumber),
          MERGE_FLAG[method],
          ...(deleteBranch ? ['--delete-branch'] : []),
        ],
        cwd,
      );
    },
    getPrChecks: async (cwd, prNumber) => {
      const stdout = await gh(
        ['pr', 'view', String(prNumber), '--json', 'statusCheckRollup'],
        cwd,
      );
      return parseForgeJson(
        rollupSchema,
        stdout,
        'gh pr view',
      ).statusCheckRollup.map(checkOf);
    },
    checkAuth: (cwd) => checkCliAuth(process, GH, host, cwd),
  };
};
