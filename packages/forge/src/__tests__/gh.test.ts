import { describe, expect, it } from 'vitest';
import { createGhClient } from '../gh.ts';
import { ForgeError } from '../types.ts';
import type { PublishPrSpec, UpsertIssueSpec } from '../types.ts';
import {
  argValue,
  failed,
  ok,
  rawField,
  scriptedProcess,
} from './support/fakes.ts';
import type { Call } from './support/fakes.ts';

const PR_URL = 'https://github.com/acme/repo/pull/7';
const ISSUE_URL = 'https://github.com/acme/repo/issues/12';
const MANAGED_ISSUE = [
  '<!-- forge:start -->',
  '<!-- forge:title: Old%20title -->',
  'Old reason',
  '',
  '<!-- forge:issue:order-1 -->',
  '<!-- forge:end -->',
].join('\n');

type Reply = ReturnType<typeof ok> | ((call: Call) => ReturnType<typeof ok>);

const json = (value: unknown) => ok(JSON.stringify(value));

const openPr = (overrides: Record<string, unknown> = {}) => ({
  number: 7,
  url: PR_URL,
  isDraft: false,
  title: 'feat(a): add a',
  body: null,
  ...overrides,
});

const repliesFor = (replies: Record<string, Reply>) => (call: Call) => {
  const reply =
    replies[`${call.args[0]} ${call.args[1]}`] ?? replies[call.args[0] ?? ''];
  if (reply === undefined) {
    throw new Error(`no scripted reply for gh ${call.args.join(' ')}`);
  }
  return typeof reply === 'function' ? reply(call) : reply;
};

const spec = (overrides: Partial<PublishPrSpec> = {}): PublishPrSpec => ({
  cwd: '/work/a',
  branch: 'feature/a',
  baseBranch: 'main',
  title: 'feat(a): add a',
  body: 'Summary',
  draft: false,
  ...overrides,
});

const issue = (overrides: Partial<UpsertIssueSpec> = {}): UpsertIssueSpec => ({
  cwd: '/work/a',
  key: 'order-1',
  title: 'Needs a human',
  body: 'Reason',
  ...overrides,
});

const updateCalls = (calls: Call[]): Call[] =>
  calls.filter((call) => call.args[0] === 'api' && call.args.includes('PATCH'));

describe('gh client', () => {
  describe('publishPr', () => {
    it('opens a pull request when the branch has none', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({ 'pr list': json([]), 'pr create': ok(`${PR_URL}\n`) }),
      );

      const result = await createGhClient(port).publishPr(spec());

      expect(result).toEqual({ url: PR_URL, number: 7, warnings: [] });
      const create = calls.find((call) => call.args[1] === 'create')!;
      expect(argValue(create.args, '--base')).toBe('main');
      expect(argValue(create.args, '--head')).toBe('feature/a');
      expect(argValue(create.args, '--title')).toBe('feat(a): add a');
      expect(argValue(create.args, '--body')).toContain('Summary');
      expect(create.args).not.toContain('--draft');
    });

    it('opens a draft pull request when asked', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({ 'pr list': json([]), 'pr create': ok(`${PR_URL}\n`) }),
      );

      await createGhClient(port).publishPr(spec({ draft: true }));

      expect(calls.find((call) => call.args[1] === 'create')!.args).toContain(
        '--draft',
      );
    });

    it('updates the open pull request and keeps the text a person wrote around the markers', async () => {
      const existing = [
        'Reviewer notes',
        '<!-- forge:start -->',
        'old generated text',
        '<!-- forge:end -->',
        'Trailing words',
      ].join('\n');
      const { port, calls } = scriptedProcess(
        repliesFor({
          'pr list': json([openPr({ body: existing })]),
          api: ok('{}'),
        }),
      );

      const result = await createGhClient(port).publishPr(spec());

      const body = rawField(updateCalls(calls)[0]!.args, 'body')!;
      expect(body).toContain('Reviewer notes');
      expect(body).toContain('Trailing words');
      expect(body).toContain('Summary');
      expect(body).not.toContain('old generated text');
      expect(result).toEqual({ url: PR_URL, number: 7, warnings: [] });
    });

    it('leaves the body alone and warns when the managed markers are broken', async () => {
      const existing = 'Notes\n<!-- forge:start -->\nno end marker';
      const { port, calls } = scriptedProcess(
        repliesFor({
          'pr list': json([openPr({ body: existing })]),
          api: ok('{}'),
        }),
      );

      const result = await createGhClient(port).publishPr(spec());

      expect(rawField(updateCalls(calls)[0]!.args, 'body')).toBeUndefined();
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings[0]).toContain('markers');
    });

    it('marks the open pull request ready once the caller stops asking for a draft', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'pr list': json([openPr({ isDraft: true })]),
          api: ok('{}'),
          'pr ready': ok(),
        }),
      );

      await createGhClient(port).publishPr(spec({ draft: false }));

      expect(
        calls.find((call) => call.args[0] === 'pr' && call.args[1] === 'ready')!
          .args,
      ).toEqual(['pr', 'ready', '7']);
    });

    it('returns an open pull request to draft when the caller asks for one', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'pr list': json([openPr({ isDraft: false })]),
          api: ok('{}'),
          'pr ready': ok(),
        }),
      );

      await createGhClient(port).publishPr(spec({ draft: true }));

      expect(
        calls.find((call) => call.args[0] === 'pr' && call.args[1] === 'ready')!
          .args,
      ).toContain('--undo');
    });

    it('keeps a title a person edited on the forge', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'pr list': json([openPr({ title: 'Human wording' })]),
          api: ok('{}'),
        }),
      );

      await createGhClient(port).publishPr(
        spec({ wipTitle: /^chore\(bot\): WIP / }),
      );

      expect(rawField(updateCalls(calls)[0]!.args, 'title')).toBe(
        'Human wording',
      );
    });

    it('replaces a title the caller wrote earlier', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'pr list': json([openPr({ title: 'chore(bot): WIP old' })]),
          api: ok('{}'),
        }),
      );

      await createGhClient(port).publishPr(
        spec({ wipTitle: /^chore\(bot\): WIP / }),
      );

      expect(rawField(updateCalls(calls)[0]!.args, 'title')).toBe(
        'feat(a): add a',
      );
    });

    it('names only the subcommand when the CLI fails, never the body', async () => {
      const { port } = scriptedProcess(
        repliesFor({
          'pr list': json([]),
          'pr create': failed('rate limited'),
        }),
      );

      const error = await createGhClient(port)
        .publishPr(spec({ body: 'SECRET-BODY-TEXT' }))
        .then(
          () => new Error('publish did not fail'),
          (caught: Error) => caught,
        );

      expect(error.message).toBe('gh pr create failed: rate limited');
    });

    it('scrubs CLI error text with the configured redactor', async () => {
      const { port } = scriptedProcess(
        repliesFor({
          'pr list': json([]),
          'pr create': failed('token abc leaked'),
        }),
      );

      const attempt = createGhClient(port, {
        redact: (text) => text.replace('abc', '[redacted]'),
      }).publishPr(spec());

      await expect(attempt).rejects.toThrow('token [redacted] leaked');
    });

    it('rejects output it cannot read as a ForgeError', async () => {
      const { port } = scriptedProcess(
        repliesFor({ 'pr list': ok('not json') }),
      );

      await expect(
        createGhClient(port).publishPr(spec()),
      ).rejects.toBeInstanceOf(ForgeError);
    });

    it('creates and applies optional labels when opening a pull request', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'pr list': json([]),
          'pr create': ok(`${PR_URL}\n`),
          'label create': ok(),
          api: ok('[]'),
        }),
      );

      const result = await createGhClient(port).publishPr(
        spec({
          labels: [
            {
              name: 'genba:rebase',
              color: '1D76DB',
              description: 'Automated rebase in progress or blocked',
            },
          ],
        }),
      );

      expect(result).toEqual({ url: PR_URL, number: 7, warnings: [] });
      const labelCreate = calls.find(
        (call) => call.args.slice(0, 2).join(' ') === 'label create',
      )!;
      expect(labelCreate.args).toContain('genba:rebase');
      const labelAttach = calls.find(
        (call) =>
          call.args[0] === 'api' &&
          call.args[1] === 'repos/{owner}/{repo}/issues/7/labels',
      )!;
      expect(argValue(labelAttach.args, '--method')).toBe('POST');
      expect(labelAttach.args).toContain('labels[]=genba:rebase');
    });

    it('warns instead of throwing when applying labels fails', async () => {
      const { port } = scriptedProcess(
        repliesFor({
          'pr list': json([openPr()]),
          'label create': failed('already exists'),
          api: (call) =>
            call.args.includes('POST') ? failed('HTTP 403') : ok('{}'),
        }),
      );

      const result = await createGhClient(port).publishPr(
        spec({
          labels: [{ name: 'genba:rebase', color: '1D76DB' }],
        }),
      );

      expect(result.url).toBe(PR_URL);
      expect(result.number).toBe(7);
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings[0]).toContain('labels not applied');
    });

    it('removes labels on an open pull request and ignores 404', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'pr list': json([openPr()]),
          api: (call) =>
            call.args.includes('DELETE') ? failed('HTTP 404') : ok('{}'),
        }),
      );

      const result = await createGhClient(port).publishPr(
        spec({ removeLabels: ['genba:rebase'] }),
      );

      expect(result.warnings).toEqual([]);
      const remove = calls.find(
        (call) => call.args[0] === 'api' && call.args.includes('DELETE'),
      )!;
      expect(remove.args[1]).toBe(
        'repos/{owner}/{repo}/issues/7/labels/genba%3Arebase',
      );
    });

    it('omits title from the update payload when preserveTitle is set', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'pr list': json([openPr({ title: 'feat(a): original title' })]),
          api: ok('{}'),
        }),
      );

      await createGhClient(port).publishPr(
        spec({
          title: 'Rebase PR #7 (feature/a onto main)',
          preserveTitle: true,
        }),
      );

      expect(rawField(updateCalls(calls)[0]!.args, 'title')).toBeUndefined();
    });
  });

  describe('upsertIssue', () => {
    it('creates an issue with its labels when no open issue carries the key', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'issue list': json([]),
          'label create': ok(),
          'issue create': ok(`${ISSUE_URL}\n`),
        }),
      );

      const result = await createGhClient(port).upsertIssue(
        issue({
          labels: [
            { name: 'triage', color: 'D93F0B', description: 'Escalation' },
          ],
        }),
      );

      expect(result).toEqual({ url: ISSUE_URL, number: 12, warnings: [] });
      const create = calls.find(
        (call) => call.args.slice(0, 2).join(' ') === 'issue create',
      )!;
      expect(create.args).toContain('--label');
      expect(create.args).toContain('triage');
      expect(argValue(create.args, '--title')).toBe('Needs a human');
    });

    it('finds the open issue by its key and updates it instead of creating one', async () => {
      const existing = {
        number: 12,
        url: ISSUE_URL,
        title: 'Old title',
        body: MANAGED_ISSUE,
      };
      const { port, calls } = scriptedProcess(
        repliesFor({ 'issue list': json([existing]), api: ok('{}') }),
      );

      const result = await createGhClient(port).upsertIssue(
        issue({ title: 'New title' }),
      );

      expect(result).toEqual({ url: ISSUE_URL, number: 12, warnings: [] });
      expect(calls.some((call) => call.args[1] === 'create')).toBe(false);
      expect(argValue(updateCalls(calls)[0]!.args, '--method')).toBe('PATCH');
      expect(updateCalls(calls)[0]!.args[1]).toContain('issues/12');
      expect(rawField(updateCalls(calls)[0]!.args, 'title')).toBe('New title');
    });

    it('keeps the found issue and warns when the forge refuses the update', async () => {
      const existing = {
        number: 12,
        url: ISSUE_URL,
        title: 'Old title',
        body: MANAGED_ISSUE,
      };
      const { port } = scriptedProcess(
        repliesFor({
          'issue list': json([existing]),
          api: failed('HTTP 403: Resource not accessible'),
        }),
      );

      const result = await createGhClient(port).upsertIssue(issue());

      expect(result.number).toBe(12);
      expect(result.url).toBe(ISSUE_URL);
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings[0]).toContain('issue not updated');
    });

    it('creates the issue even when a label cannot be created', async () => {
      const { port } = scriptedProcess(
        repliesFor({
          'issue list': json([]),
          'label create': failed('label already exists'),
          'issue create': ok(`${ISSUE_URL}\n`),
        }),
      );

      const result = await createGhClient(port).upsertIssue(
        issue({ labels: [{ name: 'triage', color: 'D93F0B' }] }),
      );

      expect(result).toEqual({ url: ISSUE_URL, number: 12, warnings: [] });
    });
  });

  describe('status and checks', () => {
    it.each([
      ['OPEN', 'open'],
      ['MERGED', 'merged'],
      ['CLOSED', 'closed'],
    ] as const)('maps a %s pull request to %s', async (state, outcome) => {
      const { port } = scriptedProcess(
        repliesFor({ 'pr view': json({ state }) }),
      );

      expect(await createGhClient(port).getPrStatus('/work/a', 7)).toBe(
        outcome,
      );
    });

    it.each([
      ['MERGEABLE', 'OPEN', 'mergeable', 'open'],
      ['CONFLICTING', 'OPEN', 'conflicting', 'open'],
      ['UNKNOWN', 'CLOSED', 'unknown', 'closed'],
    ] as const)(
      'maps pr info with %s mergeable and %s state',
      async (ghMergeable, ghState, mergeable, state) => {
        const { port, calls } = scriptedProcess(
          repliesFor({
            'pr view': json({
              state: ghState,
              headRefName: 'feat/x',
              baseRefName: 'main',
              headRefOid: 'abc1234',
              mergeable: ghMergeable,
              url: PR_URL,
            }),
          }),
        );

        const info = await createGhClient(port).getPrInfo('/work/a', 7);

        expect(info).toEqual({
          number: 7,
          url: PR_URL,
          state,
          headBranch: 'feat/x',
          baseBranch: 'main',
          headSha: 'abc1234',
          mergeable,
        });
        expect(calls[0]!.args).toEqual([
          'pr',
          'view',
          '7',
          '--json',
          'state,headRefName,baseRefName,headRefOid,mergeable,url',
        ]);
      },
    );

    it('maps check runs and status contexts to passing, failing or pending', async () => {
      const rollup = [
        {
          __typename: 'CheckRun',
          name: 'build',
          status: 'COMPLETED',
          conclusion: 'SUCCESS',
        },
        {
          __typename: 'CheckRun',
          name: 'docs',
          status: 'COMPLETED',
          conclusion: 'SKIPPED',
        },
        {
          __typename: 'CheckRun',
          name: 'lint',
          status: 'IN_PROGRESS',
          conclusion: '',
        },
        {
          __typename: 'CheckRun',
          name: 'test',
          status: 'COMPLETED',
          conclusion: 'FAILURE',
        },
        { __typename: 'StatusContext', context: 'deploy', state: 'PENDING' },
        { __typename: 'StatusContext', context: 'review', state: 'SUCCESS' },
        { __typename: 'StatusContext', context: 'audit', state: 'FAILURE' },
      ];
      const { port } = scriptedProcess(
        repliesFor({ 'pr view': json({ statusCheckRollup: rollup }) }),
      );

      expect(await createGhClient(port).getPrChecks('/work/a', 7)).toEqual([
        { name: 'build', outcome: 'passing' },
        { name: 'docs', outcome: 'passing' },
        { name: 'lint', outcome: 'pending' },
        { name: 'test', outcome: 'failing' },
        { name: 'deploy', outcome: 'pending' },
        { name: 'review', outcome: 'passing' },
        { name: 'audit', outcome: 'failing' },
      ]);
    });
  });

  describe('getPrDetails and mergePr', () => {
    it('returns pr metadata, changed files, and diff', async () => {
      const diff = 'diff --git a/src/a.ts b/src/a.ts\n+const a = 1;\n';
      const { port, calls } = scriptedProcess(
        repliesFor({
          'pr view': json({
            number: 7,
            url: PR_URL,
            title: 'feat(a): add a',
            body: null,
            state: 'OPEN',
            isDraft: true,
            mergeable: 'MERGEABLE',
            headRefName: 'feat/a',
            baseRefName: 'main',
            additions: 1,
            deletions: 0,
            files: [{ path: 'src/a.ts', additions: 1, deletions: 0 }],
          }),
          'pr diff': ok(diff),
        }),
      );

      const details = await createGhClient(port).getPrDetails('/work/a', 7);

      expect(details).toEqual({
        number: 7,
        url: PR_URL,
        title: 'feat(a): add a',
        body: '',
        state: 'open',
        isDraft: true,
        mergeable: 'mergeable',
        headBranch: 'feat/a',
        baseBranch: 'main',
        additions: 1,
        deletions: 0,
        files: [{ path: 'src/a.ts', additions: 1, deletions: 0 }],
        diff,
        diffTruncated: false,
      });
      expect(calls[0]!.args).toEqual([
        'pr',
        'view',
        '7',
        '--json',
        'title,body,state,isDraft,mergeable,headRefName,baseRefName,additions,deletions,files,url,number',
      ]);
      expect(calls[1]!.args).toEqual(['pr', 'diff', '7', '--color', 'never']);
    });

    it('truncates diffs larger than 200 KB', async () => {
      const largeDiff = 'a'.repeat(200 * 1024 + 50);
      const { port } = scriptedProcess(
        repliesFor({
          'pr view': json({
            number: 7,
            url: PR_URL,
            title: 'feat(a): big diff',
            body: 'desc',
            state: 'OPEN',
            isDraft: false,
            mergeable: 'MERGEABLE',
            headRefName: 'feat/a',
            baseRefName: 'main',
            additions: 100,
            deletions: 0,
            files: [],
          }),
          'pr diff': ok(largeDiff),
        }),
      );

      const details = await createGhClient(port).getPrDetails('/work/a', 7);

      expect(details.diffTruncated).toBe(true);
      expect(Buffer.byteLength(details.diff, 'utf8')).toBe(200 * 1024);
    });

    it('rejects invalid JSON from gh pr view as ForgeError', async () => {
      const { port } = scriptedProcess(
        repliesFor({ 'pr view': ok('not-json') }),
      );

      await expect(
        createGhClient(port).getPrDetails('/work/a', 7),
      ).rejects.toBeInstanceOf(ForgeError);
    });

    it('merges with squash and delete-branch by default', async () => {
      const { port, calls } = scriptedProcess(repliesFor({ 'pr merge': ok() }));

      await createGhClient(port).mergePr('/work/a', 7);

      expect(calls[0]!.args).toEqual([
        'pr',
        'merge',
        '7',
        '--squash',
        '--delete-branch',
      ]);
    });

    it.each([
      ['merge', false, ['pr', 'merge', '7', '--merge']],
      ['rebase', false, ['pr', 'merge', '7', '--rebase']],
      ['squash', true, ['pr', 'merge', '7', '--squash', '--delete-branch']],
    ] as const)(
      'passes %s method and deleteBranch=%s to gh pr merge',
      async (method, deleteBranch, expectedArgs) => {
        const { port, calls } = scriptedProcess(
          repliesFor({ 'pr merge': ok() }),
        );

        await createGhClient(port).mergePr('/work/a', 7, {
          method,
          deleteBranch,
        });

        expect(calls[0]!.args).toEqual(expectedArgs);
      },
    );

    it('throws ForgeError when gh pr merge fails', async () => {
      const { port } = scriptedProcess(
        repliesFor({ 'pr merge': failed('merge conflict') }),
      );

      await expect(
        createGhClient(port).mergePr('/work/a', 7),
      ).rejects.toBeInstanceOf(ForgeError);
      await expect(createGhClient(port).mergePr('/work/a', 7)).rejects.toThrow(
        'gh pr merge failed: merge conflict',
      );
    });
  });

  describe('issue apis', () => {
    it('lists issues with filters and maps OPEN/CLOSED states and null body', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'issue list': json([
            {
              number: 12,
              url: ISSUE_URL,
              title: 'Order 1',
              body: null,
              state: 'OPEN',
              labels: [{ name: 'genba:order' }],
              updatedAt: '2026-12-29T00:00:00Z',
            },
            {
              number: 13,
              url: 'https://github.com/acme/repo/issues/13',
              title: 'Order 2',
              body: 'Details',
              state: 'CLOSED',
              labels: [],
              updatedAt: '2026-12-28T00:00:00Z',
            },
          ]),
        }),
      );

      const result = await createGhClient(port).listIssues('/work/a', {
        label: 'genba:order',
        state: 'all',
        limit: 50,
      });

      expect(result).toEqual([
        {
          number: 12,
          url: ISSUE_URL,
          title: 'Order 1',
          body: '',
          state: 'open',
          labels: ['genba:order'],
          updatedAt: '2026-12-29T00:00:00Z',
        },
        {
          number: 13,
          url: 'https://github.com/acme/repo/issues/13',
          title: 'Order 2',
          body: 'Details',
          state: 'closed',
          labels: [],
          updatedAt: '2026-12-28T00:00:00Z',
        },
      ]);
      expect(argValue(calls[0]!.args, '--state')).toBe('all');
      expect(argValue(calls[0]!.args, '--label')).toBe('genba:order');
      expect(argValue(calls[0]!.args, '--limit')).toBe('50');
    });

    it('fetches a single issue', async () => {
      const { port } = scriptedProcess(
        repliesFor({
          'issue view': json({
            number: 12,
            url: ISSUE_URL,
            title: 'Order 1',
            body: 'Body text',
            state: 'OPEN',
            labels: [{ name: 'genba:order' }],
            updatedAt: '2026-12-29T00:00:00Z',
          }),
        }),
      );

      const result = await createGhClient(port).getIssue('/work/a', 12);

      expect(result).toEqual({
        number: 12,
        url: ISSUE_URL,
        title: 'Order 1',
        body: 'Body text',
        state: 'open',
        labels: ['genba:order'],
        updatedAt: '2026-12-29T00:00:00Z',
      });
    });

    it('creates an issue, ensures labels with --force, and warns on label create failure', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'label create': failed('token abc denied'),
          'issue create': ok(`${ISSUE_URL}\n`),
        }),
      );

      const result = await createGhClient(port, {
        redact: (text) => text.replace('abc', '[redacted]'),
      }).createIssue({
        cwd: '/work/a',
        title: 'Order 1',
        body: 'Order body',
        labels: [{ name: 'genba:order', color: '1D76DB' }],
      });

      expect(result.number).toBe(12);
      expect(result.url).toBe(ISSUE_URL);
      expect(result.warnings).toEqual([
        'label "genba:order" not created: token [redacted] denied',
      ]);
      const labelCall = calls.find(
        (call) => call.args.slice(0, 2).join(' ') === 'label create',
      )!;
      expect(labelCall.args).toContain('--force');
    });

    it('closes an issue and ignores already closed errors', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({ 'issue close': ok() }),
      );
      await createGhClient(port).closeIssue('/work/a', 12);
      expect(calls[0]!.args).toEqual(['issue', 'close', '12']);

      const alreadyClosed = scriptedProcess(
        repliesFor({ 'issue close': failed('Issue #12 is already closed') }),
      );
      await expect(
        createGhClient(alreadyClosed.port).closeIssue('/work/a', 12),
      ).resolves.toBeUndefined();

      const failing = scriptedProcess(
        repliesFor({ 'issue close': failed('secret abc leaked') }),
      );
      await expect(
        createGhClient(failing.port, {
          redact: (text) => text.replace('abc', '[redacted]'),
        }).closeIssue('/work/a', 12),
      ).rejects.toThrow('secret [redacted] leaked');
    });

    it('comments on an issue and redacts CLI errors', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({ 'issue comment': ok() }),
      );
      await createGhClient(port).commentIssue('/work/a', 12, 'Note body');
      expect(calls[0]!.args).toEqual([
        'issue',
        'comment',
        '12',
        '--body',
        'Note body',
      ]);

      const failing = scriptedProcess(
        repliesFor({ 'issue comment': failed('secret abc leaked') }),
      );
      await expect(
        createGhClient(failing.port, {
          redact: (text) => text.replace('abc', '[redacted]'),
        }).commentIssue('/work/a', 12, 'Note body'),
      ).rejects.toThrow('secret [redacted] leaked');
    });

    it('sets issue labels via gh api, ignores 404 on delete, and warns on other failures', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'label create': ok(),
          api: (call) => {
            if (call.args.includes('POST')) return failed('HTTP 403');
            if (call.args[1]?.endsWith('missing')) return failed('HTTP 404');
            return failed('HTTP 500');
          },
        }),
      );

      const warnings = await createGhClient(port).setIssueLabels({
        cwd: '/work/a',
        issueNumber: 12,
        add: [{ name: 'genba:order', color: '1D76DB' }],
        remove: ['missing', 'broken'],
      });

      expect(warnings).toHaveLength(2);
      expect(warnings[0]).toContain('labels not applied');
      expect(warnings[1]).toContain('label "broken" not removed');
      expect(
        calls.some(
          (call) =>
            call.args[0] === 'api' &&
            call.args[1] === 'repos/{owner}/{repo}/issues/12/labels/missing',
        ),
      ).toBe(true);
    });
  });

  describe('listPrs, closePr, and setPrDraft', () => {
    it('lists open PRs by default and maps fields', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'pr list': json([
            {
              number: 7,
              url: PR_URL,
              title: 'feat(a): add a',
              state: 'OPEN',
              isDraft: true,
              mergeable: 'MERGEABLE',
              headRefName: 'feat/a',
              baseRefName: 'main',
              updatedAt: '2026-12-31T10:00:00Z',
            },
          ]),
        }),
      );

      const result = await createGhClient(port).listPrs('/work/a');

      expect(result).toEqual([
        {
          number: 7,
          url: PR_URL,
          title: 'feat(a): add a',
          state: 'open',
          isDraft: true,
          mergeable: 'mergeable',
          headBranch: 'feat/a',
          baseBranch: 'main',
          updatedAt: '2026-12-31T10:00:00Z',
        },
      ]);
      expect(argValue(calls[0]!.args, '--state')).toBe('open');
      expect(argValue(calls[0]!.args, '--limit')).toBe('100');
      expect(calls[0]!.args).not.toContain('--base');
    });

    it('filters PRs by baseBranch, state, and limit and returns empty array when no matches', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({ 'pr list': json([]) }),
      );

      const result = await createGhClient(port).listPrs('/work/a', {
        baseBranch: 'develop',
        state: 'all',
        limit: 25,
      });

      expect(result).toEqual([]);
      expect(argValue(calls[0]!.args, '--state')).toBe('all');
      expect(argValue(calls[0]!.args, '--base')).toBe('develop');
      expect(argValue(calls[0]!.args, '--limit')).toBe('25');
    });

    it('skips CLI call when listPrs limit is zero or negative', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({ 'pr list': json([]) }),
      );

      expect(
        await createGhClient(port).listPrs('/work/a', { limit: 0 }),
      ).toEqual([]);
      expect(calls).toHaveLength(0);
    });

    it('closes a PR with optional comment and redacts CLI errors', async () => {
      const { port, calls } = scriptedProcess(repliesFor({ 'pr close': ok() }));

      await createGhClient(port).closePr('/work/a', 7);
      expect(calls[0]!.args).toEqual(['pr', 'close', '7']);

      await createGhClient(port).closePr('/work/a', 7, {
        comment: 'Superseded by #8',
      });
      expect(calls[1]!.args).toEqual([
        'pr',
        'close',
        '7',
        '--comment',
        'Superseded by #8',
      ]);

      await createGhClient(port).closePr('/work/a', 7, { comment: '   ' });
      expect(calls[2]!.args).toEqual(['pr', 'close', '7']);

      const failing = scriptedProcess(
        repliesFor({ 'pr close': failed('token abc denied') }),
      );
      await expect(
        createGhClient(failing.port, {
          redact: (text) => text.replace('abc', '[redacted]'),
        }).closePr('/work/a', 7),
      ).rejects.toThrow('token [redacted] denied');
    });

    it('toggles PR draft state with gh pr ready and --undo', async () => {
      const { port, calls } = scriptedProcess(repliesFor({ 'pr ready': ok() }));

      await createGhClient(port).setPrDraft('/work/a', 7, true);
      await createGhClient(port).setPrDraft('/work/a', 7, false);

      expect(calls[0]!.args).toEqual(['pr', 'ready', '7', '--undo']);
      expect(calls[1]!.args).toEqual(['pr', 'ready', '7']);
    });

    it('propagates redacted ForgeError when setPrDraft fails', async () => {
      const { port } = scriptedProcess(
        repliesFor({ 'pr ready': failed('secret abc error') }),
      );

      await expect(
        createGhClient(port, {
          redact: (text) => text.replace('abc', '[redacted]'),
        }).setPrDraft('/work/a', 7, false),
      ).rejects.toThrow('secret [redacted] error');
    });
  });

  describe('checkAuth', () => {
    it('reports authenticated when gh accepts the login', async () => {
      const { port } = scriptedProcess(repliesFor({ auth: ok() }));

      expect(await createGhClient(port).checkAuth('/work/a')).toBe(true);
    });

    it('reports unauthenticated when gh refuses the login', async () => {
      const { port } = scriptedProcess(
        repliesFor({ auth: failed('not logged in') }),
      );

      expect(await createGhClient(port).checkAuth('/work/a')).toBe(false);
    });

    it('checks the configured host when one is given', async () => {
      const { port, calls } = scriptedProcess(repliesFor({ auth: ok() }));

      await createGhClient(port, { host: 'git.acme.test' }).checkAuth(
        '/work/a',
      );

      expect(calls[0]!.args).toEqual([
        'auth',
        'status',
        '--hostname',
        'git.acme.test',
      ]);
    });
  });
});
