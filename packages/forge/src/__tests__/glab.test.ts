import { describe, expect, it } from 'vitest';
import { createGlabClient } from '../glab.ts';
import { ForgeError } from '../types.ts';
import type { PublishPrSpec, UpsertIssueSpec } from '../types.ts';
import { argValue, failed, ok, scriptedProcess } from './support/fakes.ts';
import type { Call } from './support/fakes.ts';

const MR_URL = 'https://gitlab.com/acme/repo/-/merge_requests/3';
const ISSUE_URL = 'https://gitlab.com/acme/repo/-/issues/9';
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

const openMr = (overrides: Record<string, unknown> = {}) => ({
  iid: 3,
  web_url: MR_URL,
  draft: false,
  title: 'feat(a): add a',
  description: null,
  ...overrides,
});

const repliesFor = (replies: Record<string, Reply>) => (call: Call) => {
  const reply =
    replies[`${call.args[0]} ${call.args[1]}`] ?? replies[call.args[0] ?? ''];
  if (reply === undefined) {
    throw new Error(`no scripted reply for glab ${call.args.join(' ')}`);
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

const callOf = (calls: Call[], command: string): Call => {
  const found = calls.find(
    (call) => call.args.slice(0, 2).join(' ') === command,
  );
  if (found === undefined) throw new Error(`no call to glab ${command}`);
  return found;
};

describe('glab client', () => {
  describe('publishPr', () => {
    it('opens a merge request when the branch has none', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({ 'mr list': json([]), 'mr create': ok(`${MR_URL}\n`) }),
      );

      const result = await createGlabClient(port).publishPr(spec());

      expect(result).toEqual({ url: MR_URL, number: 3, warnings: [] });
      const create = callOf(calls, 'mr create');
      expect(argValue(create.args, '--source-branch')).toBe('feature/a');
      expect(argValue(create.args, '--target-branch')).toBe('main');
      expect(argValue(create.args, '--description')).toContain('Summary');
      expect(create.args).toContain('--yes');
      expect(create.args).not.toContain('--draft');
    });

    it('opens a draft merge request when asked', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({ 'mr list': json([]), 'mr create': ok(`${MR_URL}\n`) }),
      );

      await createGlabClient(port).publishPr(spec({ draft: true }));

      expect(callOf(calls, 'mr create').args).toContain('--draft');
    });

    it('updates the open merge request and keeps the text a person wrote around the markers', async () => {
      const existing = [
        'Reviewer notes',
        '<!-- forge:start -->',
        'old generated text',
        '<!-- forge:end -->',
        'Trailing words',
      ].join('\n');
      const { port, calls } = scriptedProcess(
        repliesFor({
          'mr list': json([openMr({ description: existing })]),
          'mr update': ok(),
        }),
      );

      const result = await createGlabClient(port).publishPr(spec());

      const body = argValue(callOf(calls, 'mr update').args, '--description')!;
      expect(body).toContain('Reviewer notes');
      expect(body).toContain('Trailing words');
      expect(body).toContain('Summary');
      expect(body).not.toContain('old generated text');
      expect(result).toEqual({ url: MR_URL, number: 3, warnings: [] });
    });

    it('leaves the description alone and warns when the managed markers are broken', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'mr list': json([
            openMr({ description: '<!-- forge:end -->\nnotes' }),
          ]),
          'mr update': ok(),
        }),
      );

      const result = await createGlabClient(port).publishPr(spec());

      expect(callOf(calls, 'mr update').args).not.toContain('--description');
      expect(result.warnings).toHaveLength(1);
    });

    it('marks a draft merge request ready and strips the Draft prefix from its title', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'mr list': json([
            openMr({ draft: true, title: 'Draft: feat(a): add a' }),
          ]),
          'mr update': ok(),
        }),
      );

      await createGlabClient(port).publishPr(spec({ draft: false }));

      const update = callOf(calls, 'mr update');
      expect(update.args).toContain('--ready');
      expect(argValue(update.args, '--title')).toBe('feat(a): add a');
    });

    it('keeps a title a person edited on the forge, Draft prefix included', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'mr list': json([
            openMr({ draft: true, title: 'Draft: Human wording' }),
          ]),
          'mr update': ok(),
        }),
      );

      await createGlabClient(port).publishPr(
        spec({ draft: true, wipTitle: /^chore\(bot\): WIP / }),
      );

      expect(argValue(callOf(calls, 'mr update').args, '--title')).toBe(
        'Draft: Human wording',
      );
    });

    it('shows the Draft prefix on the title of a draft merge request', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({ 'mr list': json([openMr()]), 'mr update': ok() }),
      );

      await createGlabClient(port).publishPr(spec({ draft: true }));

      const update = callOf(calls, 'mr update');
      expect(update.args).toContain('--draft');
      expect(argValue(update.args, '--title')).toBe('Draft: feat(a): add a');
    });

    it('replaces a draft title the caller wrote earlier', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'mr list': json([
            openMr({ draft: true, title: 'Draft: chore(bot): WIP old' }),
          ]),
          'mr update': ok(),
        }),
      );

      await createGlabClient(port).publishPr(
        spec({ draft: true, wipTitle: /^chore\(bot\): WIP / }),
      );

      expect(argValue(callOf(calls, 'mr update').args, '--title')).toBe(
        'Draft: feat(a): add a',
      );
    });

    it('names only the subcommand when the CLI fails, never the body', async () => {
      const { port } = scriptedProcess(
        repliesFor({ 'mr list': json([]), 'mr create': failed('boom') }),
      );

      const error = await createGlabClient(port)
        .publishPr(spec({ body: 'SECRET-BODY-TEXT' }))
        .then(
          () => new Error('publish did not fail'),
          (caught: Error) => caught,
        );

      expect(error.message).toBe('glab mr create failed: boom');
    });

    it('creates and applies optional labels and warns on failure', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'mr list': json([]),
          'mr create': ok(`${MR_URL}\n`),
          'label create': ok(),
          'mr update': failed('HTTP 403'),
        }),
      );

      const result = await createGlabClient(port).publishPr(
        spec({
          labels: [{ name: 'genba:rebase', color: '1D76DB' }],
        }),
      );

      expect(result.url).toBe(MR_URL);
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings[0]).toContain('labels not updated');
      const labelCreate = calls.find(
        (call) => call.args.slice(0, 2).join(' ') === 'label create',
      )!;
      expect(labelCreate.args).toContain('genba:rebase');
    });

    it('omits title from mr update when preserveTitle is set and draft state is unchanged', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'mr list': json([openMr({ draft: true, title: 'Draft: original' })]),
          'mr update': ok(),
        }),
      );

      await createGlabClient(port).publishPr(
        spec({
          draft: true,
          title: 'Rebase PR #3 (feature/a onto main)',
          preserveTitle: true,
        }),
      );

      expect(callOf(calls, 'mr update').args).not.toContain('--title');
    });
  });

  describe('upsertIssue', () => {
    it('creates an issue with its label when no open issue carries the key', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'issue list': json([]),
          'label create': ok(),
          'issue create': ok(`${ISSUE_URL}\n`),
        }),
      );

      const result = await createGlabClient(port).upsertIssue(
        issue({ labels: [{ name: 'triage', color: 'D93F0B' }] }),
      );

      expect(result).toEqual({ url: ISSUE_URL, number: 9, warnings: [] });
      const create = callOf(calls, 'issue create');
      expect(create.args).toContain('triage');
      expect(argValue(create.args, '--title')).toBe('Needs a human');
    });

    it('creates the issue even when a label cannot be created', async () => {
      const { port } = scriptedProcess(
        repliesFor({
          'issue list': json([]),
          'label create': failed('label already exists'),
          'issue create': ok(`${ISSUE_URL}\n`),
        }),
      );

      const result = await createGlabClient(port).upsertIssue(
        issue({ labels: [{ name: 'triage', color: 'D93F0B' }] }),
      );

      expect(result).toEqual({ url: ISSUE_URL, number: 9, warnings: [] });
    });

    it('updates the issue found by its key', async () => {
      const existing = {
        iid: 9,
        web_url: ISSUE_URL,
        title: 'Old title',
        description: MANAGED_ISSUE,
      };
      const { port, calls } = scriptedProcess(
        repliesFor({ 'issue list': json([existing]), 'issue update': ok() }),
      );

      const result = await createGlabClient(port).upsertIssue(
        issue({ title: 'New title' }),
      );

      expect(result).toEqual({ url: ISSUE_URL, number: 9, warnings: [] });
      const update = callOf(calls, 'issue update');
      expect(update.args).toContain('9');
      expect(argValue(update.args, '--title')).toBe('New title');
    });

    it('finds the issue on a later page of the listing', async () => {
      const page = (iids: number[], matching: boolean) =>
        iids.map((iid) => ({
          iid,
          web_url: `https://gitlab.com/acme/repo/-/issues/${iid}`,
          title: 'other',
          description: matching ? '<!-- forge:issue:order-1 -->' : null,
        }));
      const firstPage = Array.from({ length: 100 }, (_, index) => index + 1);
      const { port } = scriptedProcess(
        repliesFor({
          'issue list': (call) =>
            json(
              argValue(call.args, '--page') === '1'
                ? page(firstPage, false)
                : page([42], true),
            ),
          'issue update': ok(),
        }),
      );

      const result = await createGlabClient(port).upsertIssue(issue());

      expect(result.number).toBe(42);
    });

    it('keeps the issue and warns when GitLab refuses the update', async () => {
      const existing = {
        iid: 9,
        web_url: ISSUE_URL,
        title: 'Old',
        description: MANAGED_ISSUE,
      };
      const { port } = scriptedProcess(
        repliesFor({
          'issue list': json([existing]),
          'issue update': failed('403 Forbidden'),
        }),
      );

      const result = await createGlabClient(port).upsertIssue(issue());

      expect(result.number).toBe(9);
      expect(result.warnings[0]).toContain('issue not updated');
    });
  });

  describe('status and checks', () => {
    it.each([
      ['opened', 'open'],
      ['locked', 'open'],
      ['merged', 'merged'],
      ['closed', 'closed'],
    ] as const)('maps a %s merge request to %s', async (state, outcome) => {
      const { port } = scriptedProcess(
        repliesFor({ 'mr view': json({ state }) }),
      );

      expect(await createGlabClient(port).getPrStatus('/work/a', 3)).toBe(
        outcome,
      );
    });

    it.each([
      [false, 'mergeable', 'opened', 'mergeable', 'open'],
      [true, 'conflict', 'opened', 'conflicting', 'open'],
      [false, 'checking', 'locked', 'unknown', 'open'],
      [false, 'unchecked', 'merged', 'unknown', 'merged'],
    ] as const)(
      'maps mr info (conflicts=%s, status=%s, state=%s)',
      async (
        has_conflicts,
        detailed_merge_status,
        glabState,
        mergeable,
        state,
      ) => {
        const { port, calls } = scriptedProcess(
          repliesFor({
            'mr view': json({
              web_url: MR_URL,
              state: glabState,
              source_branch: 'feat/x',
              target_branch: 'main',
              sha: 'def5678',
              has_conflicts,
              detailed_merge_status,
            }),
          }),
        );

        const info = await createGlabClient(port).getPrInfo('/work/a', 3);

        expect(info).toEqual({
          number: 3,
          url: MR_URL,
          state,
          headBranch: 'feat/x',
          baseBranch: 'main',
          headSha: 'def5678',
          mergeable,
        });
        expect(calls[0]!.args).toEqual(['mr', 'view', '3', '--output', 'json']);
      },
    );

    it('maps pipeline jobs to checks, leaving out skipped and superseded attempts', async () => {
      const jobs = [
        { name: 'build', status: 'success' },
        { name: 'test', status: 'failed' },
        { name: 'lint', status: 'running' },
        { name: 'docs', status: 'skipped' },
        { name: 'flaky', status: 'failed', retried: true },
        { name: 'deploy', status: 'canceled' },
      ];
      const { port } = scriptedProcess(
        repliesFor({
          'mr view': json({ head_pipeline: { id: 55 } }),
          api: json(jobs),
        }),
      );

      expect(await createGlabClient(port).getPrChecks('/work/a', 3)).toEqual([
        { name: 'build', outcome: 'passing' },
        { name: 'test', outcome: 'failing' },
        { name: 'lint', outcome: 'pending' },
        { name: 'deploy', outcome: 'failing' },
      ]);
    });

    it('reports no checks when the merge request has no pipeline', async () => {
      const { port } = scriptedProcess(
        repliesFor({ 'mr view': json({ head_pipeline: null }) }),
      );

      expect(await createGlabClient(port).getPrChecks('/work/a', 3)).toEqual(
        [],
      );
    });
  });

  describe('getPrDetails and mergePr', () => {
    it('returns mr metadata, parsed diff stats, and diff', async () => {
      const diff = [
        'diff --git a/src/a.ts b/src/a.ts',
        '--- a/src/a.ts',
        '+++ b/src/a.ts',
        '@@ -1,2 +1,3 @@',
        '-const oldVal = 1;',
        '+const a = 1;',
        '+const b = 2;',
        'diff --git a/src/old.ts b/src/old.ts',
        '--- a/src/old.ts',
        '+++ /dev/null',
        '@@ -1 +0,0 @@',
        '-export const gone = true;',
      ].join('\n');
      const { port, calls } = scriptedProcess(
        repliesFor({
          'mr view': json({
            iid: 3,
            web_url: MR_URL,
            title: 'feat(a): add a',
            description: null,
            state: 'opened',
            draft: false,
            source_branch: 'feat/a',
            target_branch: 'main',
            has_conflicts: false,
            detailed_merge_status: 'mergeable',
          }),
          'mr diff': ok(diff),
        }),
      );

      const details = await createGlabClient(port).getPrDetails('/work/a', 3);

      expect(details).toEqual({
        number: 3,
        url: MR_URL,
        title: 'feat(a): add a',
        body: '',
        state: 'open',
        isDraft: false,
        mergeable: 'mergeable',
        headBranch: 'feat/a',
        baseBranch: 'main',
        additions: 2,
        deletions: 2,
        files: [
          { path: 'src/a.ts', additions: 2, deletions: 1 },
          { path: 'src/old.ts', additions: 0, deletions: 1 },
        ],
        diff,
        diffTruncated: false,
      });
      expect(calls[0]!.args).toEqual(['mr', 'view', '3', '--output', 'json']);
      expect(calls[1]!.args).toEqual(['mr', 'diff', '3', '--color', 'never']);
    });

    it('truncates diffs larger than 200 KB', async () => {
      const largeDiff = 'x'.repeat(200 * 1024 + 50);
      const { port } = scriptedProcess(
        repliesFor({
          'mr view': json({
            iid: 3,
            web_url: MR_URL,
            title: 'feat(a): big diff',
            description: 'desc',
            state: 'opened',
            draft: false,
            source_branch: 'feat/a',
            target_branch: 'main',
            has_conflicts: false,
            detailed_merge_status: 'mergeable',
          }),
          'mr diff': ok(largeDiff),
        }),
      );

      const details = await createGlabClient(port).getPrDetails('/work/a', 3);

      expect(details.diffTruncated).toBe(true);
      expect(Buffer.byteLength(details.diff, 'utf8')).toBe(200 * 1024);
    });

    it('rejects invalid JSON from glab mr view as ForgeError', async () => {
      const { port } = scriptedProcess(repliesFor({ 'mr view': ok('{bad') }));

      await expect(
        createGlabClient(port).getPrDetails('/work/a', 3),
      ).rejects.toBeInstanceOf(ForgeError);
    });

    it('merges with squash and remove-source-branch by default', async () => {
      const { port, calls } = scriptedProcess(repliesFor({ 'mr merge': ok() }));

      await createGlabClient(port).mergePr('/work/a', 3);

      expect(calls[0]!.args).toEqual([
        'mr',
        'merge',
        '3',
        '--squash',
        '--remove-source-branch',
        '--yes',
      ]);
    });

    it.each([
      ['merge', false, ['mr', 'merge', '3', '--yes']],
      ['rebase', false, ['mr', 'merge', '3', '--rebase', '--yes']],
      [
        'squash',
        true,
        ['mr', 'merge', '3', '--squash', '--remove-source-branch', '--yes'],
      ],
    ] as const)(
      'passes %s method and deleteBranch=%s to glab mr merge',
      async (method, deleteBranch, expectedArgs) => {
        const { port, calls } = scriptedProcess(
          repliesFor({ 'mr merge': ok() }),
        );

        await createGlabClient(port).mergePr('/work/a', 3, {
          method,
          deleteBranch,
        });

        expect(calls[0]!.args).toEqual(expectedArgs);
      },
    );

    it('throws ForgeError when glab mr merge fails', async () => {
      const { port } = scriptedProcess(
        repliesFor({ 'mr merge': failed('pipeline failed') }),
      );

      await expect(
        createGlabClient(port).mergePr('/work/a', 3),
      ).rejects.toBeInstanceOf(ForgeError);
      await expect(
        createGlabClient(port).mergePr('/work/a', 3),
      ).rejects.toThrow('glab mr merge failed: pipeline failed');
    });
  });

  describe('listPrs, closePr, and setPrDraft', () => {
    it('lists open MRs by default and maps fields', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'mr list': json([
            {
              iid: 3,
              web_url: MR_URL,
              title: 'Draft: feat(a): add a',
              state: 'opened',
              draft: true,
              has_conflicts: false,
              detailed_merge_status: 'mergeable',
              source_branch: 'feat/a',
              target_branch: 'main',
              updated_at: '2026-12-31T10:00:00Z',
            },
          ]),
        }),
      );

      const result = await createGlabClient(port).listPrs('/work/a');

      expect(result).toEqual([
        {
          number: 3,
          url: MR_URL,
          title: 'Draft: feat(a): add a',
          state: 'open',
          isDraft: true,
          mergeable: 'mergeable',
          headBranch: 'feat/a',
          baseBranch: 'main',
          updatedAt: '2026-12-31T10:00:00Z',
        },
      ]);
      expect(calls[0]!.args).not.toContain('--all');
      expect(calls[0]!.args).not.toContain('--closed');
      expect(calls[0]!.args).not.toContain('--merged');
      expect(argValue(calls[0]!.args, '--per-page')).toBe('100');
    });

    it('filters MRs by target-branch, state, and limit across pages', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'mr list': (call) => {
            const page = argValue(call.args, '--page');
            if (page === '1') {
              return json([
                {
                  iid: 1,
                  web_url: MR_URL,
                  title: 'MR 1',
                  state: 'merged',
                  draft: false,
                  has_conflicts: true,
                  detailed_merge_status: 'conflict',
                  source_branch: 'feat/1',
                  target_branch: 'develop',
                  updated_at: '2026-12-31T10:00:00Z',
                },
                {
                  iid: 2,
                  web_url: 'https://gitlab.com/acme/repo/-/merge_requests/2',
                  title: 'MR 2',
                  state: 'closed',
                  draft: false,
                  has_conflicts: false,
                  detailed_merge_status: 'checking',
                  source_branch: 'feat/2',
                  target_branch: 'develop',
                  updated_at: '2026-12-30T10:00:00Z',
                },
              ]);
            }
            return json([]);
          },
        }),
      );

      const result = await createGlabClient(port).listPrs('/work/a', {
        baseBranch: 'develop',
        state: 'all',
        limit: 2,
      });

      expect(result).toHaveLength(2);
      expect(result[0]).toMatchObject({
        number: 1,
        state: 'merged',
        mergeable: 'conflicting',
        baseBranch: 'develop',
      });
      expect(result[1]).toMatchObject({
        number: 2,
        state: 'closed',
        mergeable: 'unknown',
        baseBranch: 'develop',
      });
      expect(calls[0]!.args).toContain('--all');
      expect(argValue(calls[0]!.args, '--target-branch')).toBe('develop');
      expect(argValue(calls[0]!.args, '--per-page')).toBe('2');
    });

    it('passes --closed and --merged state flags to glab mr list', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({ 'mr list': json([]) }),
      );

      await createGlabClient(port).listPrs('/work/a', { state: 'closed' });
      await createGlabClient(port).listPrs('/work/a', { state: 'merged' });

      expect(calls[0]!.args).toContain('--closed');
      expect(calls[1]!.args).toContain('--merged');
    });

    it('closes an MR, posts a note first when comment is non-empty, and redacts errors', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({ 'mr close': ok(), 'mr note': ok() }),
      );

      await createGlabClient(port).closePr('/work/a', 3);
      expect(calls).toHaveLength(1);
      expect(calls[0]!.args).toEqual(['mr', 'close', '3']);

      await createGlabClient(port).closePr('/work/a', 3, {
        comment: 'Closing obsolete MR',
      });
      expect(calls[1]!.args).toEqual([
        'mr',
        'note',
        '3',
        '--message',
        'Closing obsolete MR',
      ]);
      expect(calls[2]!.args).toEqual(['mr', 'close', '3']);

      const failing = scriptedProcess(
        repliesFor({ 'mr close': failed('token abc denied') }),
      );
      await expect(
        createGlabClient(failing.port, {
          redact: (text) => text.replace('abc', '[redacted]'),
        }).closePr('/work/a', 3),
      ).rejects.toThrow('token [redacted] denied');
    });

    it('does not close the MR if posting the close comment fails', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'mr note': failed('note failed'),
          'mr close': ok(),
        }),
      );

      await expect(
        createGlabClient(port).closePr('/work/a', 3, { comment: 'reason' }),
      ).rejects.toThrow('glab mr note failed: note failed');
      expect(calls.some((call) => call.args[1] === 'close')).toBe(false);
    });

    it('toggles MR draft state with glab mr update --draft / --ready', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({ 'mr update': ok() }),
      );

      await createGlabClient(port).setPrDraft('/work/a', 3, true);
      await createGlabClient(port).setPrDraft('/work/a', 3, false);

      expect(calls[0]!.args).toEqual(['mr', 'update', '3', '--draft', '--yes']);
      expect(calls[1]!.args).toEqual(['mr', 'update', '3', '--ready', '--yes']);
    });
  });

  describe('checkAuth', () => {
    it('reports authenticated when glab accepts the login', async () => {
      const { port } = scriptedProcess(repliesFor({ auth: ok() }));

      expect(await createGlabClient(port).checkAuth('/work/a')).toBe(true);
    });

    it('reports unauthenticated when glab refuses the login', async () => {
      const { port } = scriptedProcess(
        repliesFor({ auth: failed('not logged in') }),
      );

      expect(await createGlabClient(port).checkAuth('/work/a')).toBe(false);
    });

    it('checks the configured host when one is given', async () => {
      const { port, calls } = scriptedProcess(repliesFor({ auth: ok() }));

      await createGlabClient(port, { host: 'gitlab.acme.test' }).checkAuth(
        '/work/a',
      );

      expect(calls[0]!.args).toEqual([
        'auth',
        'status',
        '--hostname',
        'gitlab.acme.test',
      ]);
    });
  });

  describe('issue apis', () => {
    it('lists issues with pagination, state/label filters, and limit', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'issue list': (call) => {
            const page = argValue(call.args, '--page');
            if (page === '1') {
              return json([
                {
                  iid: 1,
                  web_url: ISSUE_URL,
                  title: 'Order 1',
                  description: null,
                  state: 'opened',
                  labels: ['genba:order'],
                  updated_at: '2026-12-29T00:00:00Z',
                },
                {
                  iid: 2,
                  web_url: 'https://gitlab.com/acme/repo/-/issues/2',
                  title: 'Order 2',
                  description: 'Desc',
                  state: 'closed',
                  labels: [],
                  updated_at: '2026-12-28T00:00:00Z',
                },
              ]);
            }
            return json([]);
          },
        }),
      );

      const result = await createGlabClient(port).listIssues('/work/a', {
        label: 'genba:order',
        state: 'all',
        limit: 2,
      });

      expect(result).toEqual([
        {
          number: 1,
          url: ISSUE_URL,
          title: 'Order 1',
          body: '',
          state: 'open',
          labels: ['genba:order'],
          updatedAt: '2026-12-29T00:00:00Z',
        },
        {
          number: 2,
          url: 'https://gitlab.com/acme/repo/-/issues/2',
          title: 'Order 2',
          body: 'Desc',
          state: 'closed',
          labels: [],
          updatedAt: '2026-12-28T00:00:00Z',
        },
      ]);
      expect(calls[0]!.args).toContain('--all');
      expect(argValue(calls[0]!.args, '--label')).toBe('genba:order');
    });

    it('fetches a single issue', async () => {
      const { port } = scriptedProcess(
        repliesFor({
          'issue view': json({
            iid: 9,
            web_url: ISSUE_URL,
            title: 'Order 9',
            description: 'Body text',
            state: 'closed',
            labels: ['genba:order'],
            updated_at: '2026-12-29T00:00:00Z',
          }),
        }),
      );

      const result = await createGlabClient(port).getIssue('/work/a', 9);

      expect(result).toEqual({
        number: 9,
        url: ISSUE_URL,
        title: 'Order 9',
        body: 'Body text',
        state: 'closed',
        labels: ['genba:order'],
        updatedAt: '2026-12-29T00:00:00Z',
      });
    });

    it('creates an issue, parses work_items URL, and warns on label create failure', async () => {
      const workItemUrl = 'https://gitlab.com/acme/repo/-/work_items/14';
      const { port } = scriptedProcess(
        repliesFor({
          'label create': failed('token abc denied'),
          'issue create': ok(`${workItemUrl}\n`),
        }),
      );

      const result = await createGlabClient(port, {
        redact: (text) => text.replace('abc', '[redacted]'),
      }).createIssue({
        cwd: '/work/a',
        title: 'Order 14',
        body: 'Order body',
        labels: [{ name: 'genba:order', color: '1D76DB' }],
      });

      expect(result).toEqual({
        number: 14,
        url: workItemUrl,
        warnings: ['label "genba:order" not created: token [redacted] denied'],
      });
    });

    it('closes an issue and ignores already closed errors', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({ 'issue close': ok() }),
      );
      await createGlabClient(port).closeIssue('/work/a', 9);
      expect(calls[0]!.args).toEqual(['issue', 'close', '9']);

      const alreadyClosed = scriptedProcess(
        repliesFor({
          'issue close': failed('issue #9 has already been closed'),
        }),
      );
      await expect(
        createGlabClient(alreadyClosed.port).closeIssue('/work/a', 9),
      ).resolves.toBeUndefined();

      const failing = scriptedProcess(
        repliesFor({ 'issue close': failed('secret abc leaked') }),
      );
      await expect(
        createGlabClient(failing.port, {
          redact: (text) => text.replace('abc', '[redacted]'),
        }).closeIssue('/work/a', 9),
      ).rejects.toThrow('secret [redacted] leaked');
    });

    it('comments on an issue with glab issue note and redacts CLI errors', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({ 'issue note': ok() }),
      );
      await createGlabClient(port).commentIssue('/work/a', 9, 'Note body');
      expect(calls[0]!.args).toEqual([
        'issue',
        'note',
        '9',
        '--message',
        'Note body',
      ]);

      const failing = scriptedProcess(
        repliesFor({ 'issue note': failed('secret abc leaked') }),
      );
      await expect(
        createGlabClient(failing.port, {
          redact: (text) => text.replace('abc', '[redacted]'),
        }).commentIssue('/work/a', 9, 'Note body'),
      ).rejects.toThrow('secret [redacted] leaked');
    });

    it('sets issue labels via glab issue update and warns on failure', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'label create': ok(),
          'issue update': failed('HTTP 403'),
        }),
      );

      const warnings = await createGlabClient(port).setIssueLabels({
        cwd: '/work/a',
        issueNumber: 9,
        add: [{ name: 'genba:order', color: '1D76DB' }],
        remove: ['old-label'],
      });

      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('labels not updated');
      const update = callOf(calls, 'issue update');
      expect(update.args).toContain('--label');
      expect(update.args).toContain('genba:order');
      expect(update.args).toContain('--unlabel');
      expect(update.args).toContain('old-label');
    });
  });

  it('rejects listing output it cannot read as a ForgeError', async () => {
    const { port } = scriptedProcess(repliesFor({ 'mr list': ok('{') }));

    await expect(
      createGlabClient(port).publishPr(spec()),
    ).rejects.toBeInstanceOf(ForgeError);
  });

  it('scrubs CLI error text with the configured redactor', async () => {
    const { port } = scriptedProcess(
      repliesFor({
        'mr list': json([]),
        'mr create': failed('token abc leaked'),
      }),
    );

    const error = await createGlabClient(port, {
      redact: (text) => text.replace('abc', '[redacted]'),
    })
      .publishPr(spec())
      .then(
        () => new Error('publish did not fail'),
        (caught: Error) => caught,
      );

    expect(error.message).toContain('token [redacted] leaked');
  });
});
