import { describe, expect, it } from 'vitest';
import { createNodeFs } from '@repo/os-kit/fs/node-fs';
import { createForge } from '../client.ts';
import { ForgeError } from '../types.ts';
import type {
  ForgeClient,
  ForgeConfig,
  PublishPrSpec,
  UpsertIssueSpec,
} from '../types.ts';
import {
  argValue,
  failed,
  ok,
  rawField,
  scriptedProcess,
} from './support/fakes.ts';
import type { Call } from './support/fakes.ts';

const OPERATIONS: (keyof ForgeClient)[] = [
  'currentBranch',
  'isClean',
  'status',
  'headSha',
  'hasCommit',
  'remoteUrl',
  'hasRemoteBranch',
  'hasAuthorIdentity',
  'worktreeAdd',
  'worktreeAttach',
  'worktreeRemove',
  'deleteBranch',
  'excludeLocally',
  'commit',
  'commitAll',
  'removeTracked',
  'push',
  'resetHard',
  'discardChanges',
  'baseRef',
  'mergeBase',
  'mergeBaseOf',
  'patchBetween',
  'statBetween',
  'changedPaths',
  'addedPaths',
  'diffSince',
  'commitCountSince',
  'commitsSince',
  'branchHead',
  'fetch',
  'rebase',
  'rebaseAbort',
  'isRebaseInProgress',
  'aheadBehind',
  'publishPr',
  'upsertIssue',
  'listIssues',
  'getIssue',
  'createIssue',
  'closeIssue',
  'commentIssue',
  'setIssueLabels',
  'listPrs',
  'closePr',
  'setPrDraft',
  'getPrStatus',
  'getPrInfo',
  'getPrDetails',
  'mergePr',
  'getPrChecks',
  'checkAuth',
];

const PR_URL = 'https://github.com/acme/repo/pull/7';
const MR_URL = 'https://gitlab.com/acme/repo/-/merge_requests/3';
const ISSUE_URL = 'https://gitlab.com/acme/repo/-/issues/9';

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
  title: 'Diagnosis: order-1',
  body: 'Diagnosis text',
  ...overrides,
});

const gitReplies = (remote: string | null) => (call: Call) => {
  if (call.args[0] !== 'remote') return ok('main\n');
  return remote === null ? failed('No such remote') : ok(`${remote}\n`);
};

const forgeReplies = (call: Call) => {
  if (call.args[0] === 'api') return ok('[]');
  const command = call.args.slice(0, 2).join(' ');
  switch (command) {
    case 'pr list':
    case 'mr list':
      return ok('[]');
    case 'pr create':
      return ok(`${PR_URL}\n`);
    case 'mr create':
      return ok(`${MR_URL}\n`);
    case 'issue list':
      return ok('[]');
    case 'issue create':
      return ok(`${ISSUE_URL}\n`);
    case 'issue view':
      return ok(
        JSON.stringify({
          number: 9,
          url: ISSUE_URL,
          title: 'Order 1',
          body: 'Body',
          state: 'OPEN',
          labels: [{ name: 'genba:order' }],
          updatedAt: '2026-12-29T00:00:00Z',
        }),
      );
    case 'issue close':
    case 'issue comment':
    case 'issue note':
    case 'label create':
    case 'api':
      return ok('[]');
    case 'auth status':
    case 'pr merge':
    case 'mr merge':
    case 'pr close':
    case 'mr close':
    case 'pr ready':
    case 'mr update':
    case 'mr note':
      return ok();
    case 'pr view':
      return ok(
        JSON.stringify({
          number: 7,
          url: PR_URL,
          title: 'feat(a): add a',
          body: 'Summary',
          state: 'OPEN',
          isDraft: false,
          mergeable: 'MERGEABLE',
          headRefName: 'feature/a',
          baseRefName: 'main',
          additions: 1,
          deletions: 0,
          files: [{ path: 'src/a.ts', additions: 1, deletions: 0 }],
        }),
      );
    case 'mr view':
      return ok(
        JSON.stringify({
          iid: 3,
          web_url: MR_URL,
          title: 'feat(a): add a',
          description: 'Summary',
          state: 'opened',
          draft: false,
          source_branch: 'feature/a',
          target_branch: 'main',
          has_conflicts: false,
          detailed_merge_status: 'mergeable',
        }),
      );
    case 'pr diff':
    case 'mr diff':
      return ok('diff --git a/src/a.ts b/src/a.ts\n');
    default:
      throw new Error(
        `unexpected forge call: ${call.command} ${call.args.join(' ')}`,
      );
  }
};

const respondTo = (remote: string | null) => (call: Call) =>
  call.command === 'git' ? gitReplies(remote)(call) : forgeReplies(call);

const clientWith = (remote: string | null, config?: ForgeConfig) => {
  const { port, calls } = scriptedProcess(respondTo(remote));
  const client = createForge({ process: port, fs: createNodeFs(), config });
  return { client, calls };
};

const binariesUsed = (calls: Call[]): string[] => [
  ...new Set(calls.map((call) => call.command)),
];

describe('forge client', () => {
  it('offers every git and forge operation on one flat client', () => {
    const { client } = clientWith(null);

    expect(
      OPERATIONS.filter((name) => typeof client[name] !== 'function'),
    ).toEqual([]);
  });

  it('publishes through gh when origin is a GitHub remote', async () => {
    const { client, calls } = clientWith('git@github.com:acme/repo.git');

    const result = await client.publishPr(spec());

    expect(result).toEqual({ url: PR_URL, number: 7, warnings: [] });
    expect(calls.some((call) => call.command === 'gh')).toBe(true);
    expect(calls.some((call) => call.command === 'glab')).toBe(false);
  });

  it('publishes through glab when origin is a GitLab remote', async () => {
    const { client, calls } = clientWith('https://gitlab.com/acme/repo.git');

    const result = await client.publishPr(spec());

    expect(result).toEqual({ url: MR_URL, number: 3, warnings: [] });
    expect(binariesUsed(calls)).toContain('glab');
    expect(binariesUsed(calls)).not.toContain('gh');
  });

  it('lets the configured provider win over the origin remote', async () => {
    const { client, calls } = clientWith('git@github.com:acme/repo.git', {
      provider: 'gitlab',
    });

    await client.publishPr(spec());

    expect(binariesUsed(calls)).toContain('glab');
    expect(binariesUsed(calls)).not.toContain('gh');
  });

  it('passes the configured host to the forge CLI', async () => {
    const { client, calls } = clientWith('git@code.example.com:acme/repo.git', {
      provider: 'github',
      host: 'git.acme.test',
    });

    expect(await client.checkAuth('/work/a')).toBe(true);

    expect(calls.find((call) => call.command === 'gh')!.args).toEqual([
      'auth',
      'status',
      '--hostname',
      'git.acme.test',
    ]);
  });

  it('fails with a hint when origin names no known forge and no provider is set', async () => {
    const { client, calls } = clientWith('git@code.example.com:acme/repo.git');

    await expect(client.publishPr(spec())).rejects.toBeInstanceOf(ForgeError);
    await expect(client.publishPr(spec())).rejects.toThrow('set provider');
    expect(calls.some((call) => call.command !== 'git')).toBe(false);
  });

  it('fails when there is no origin remote and no provider is set', async () => {
    const { client } = clientWith(null);

    await expect(client.getPrStatus('/work/a', 7)).rejects.toThrow(
      'set provider',
    );
  });

  it('blocks a publish before any forge CLI runs when beforePublish throws', async () => {
    const { client, calls } = clientWith('git@github.com:acme/repo.git', {
      beforePublish: () => {
        throw new ForgeError('secret found, nothing sent to the forge');
      },
    });

    await expect(client.publishPr(spec())).rejects.toThrow('secret found');
    expect(calls.some((call) => call.command === 'gh')).toBe(false);
  });

  it('gives beforePublish the spec it is about to publish', async () => {
    const seen: unknown[] = [];
    const { client } = clientWith('git@github.com:acme/repo.git', {
      beforePublish: (published) => {
        seen.push(published);
      },
    });

    await client.publishPr(spec());

    expect(seen).toEqual([spec()]);
  });

  it('blocks an issue before any forge CLI runs when beforePublish throws', async () => {
    const { client, calls } = clientWith('git@github.com:acme/repo.git', {
      beforePublish: () => {
        throw new ForgeError('secret found, nothing sent to the forge');
      },
    });

    await expect(client.upsertIssue(issue())).rejects.toThrow('secret found');
    expect(calls.some((call) => call.command === 'gh')).toBe(false);
  });

  it('gives beforePublish the issue it is about to upsert', async () => {
    const seen: unknown[] = [];
    const { client } = clientWith('git@github.com:acme/repo.git', {
      beforePublish: (published) => {
        seen.push(published);
      },
    });

    await client.upsertIssue(issue());

    expect(seen).toEqual([issue()]);
  });

  it('creates an issue through glab when origin is a GitLab remote', async () => {
    const { client, calls } = clientWith('https://gitlab.com/acme/repo.git');

    const result = await client.upsertIssue(issue());

    expect(result.url).toBe(ISSUE_URL);
    expect(binariesUsed(calls)).toContain('glab');
    expect(binariesUsed(calls)).not.toContain('gh');
  });

  it('keeps git operations working when beforePublish refuses every publish', async () => {
    const { client } = clientWith('git@github.com:acme/repo.git', {
      beforePublish: () => {
        throw new ForgeError('refused');
      },
    });

    expect(await client.currentBranch('/work/a')).toBe('main');
  });

  it('touches only git and the forge CLI it routes to', async () => {
    const { client, calls } = clientWith('git@github.com:acme/repo.git');

    await client.publishPr(spec());

    expect(binariesUsed(calls).sort()).toEqual(['gh', 'git']);
  });

  it('writes default forge markers when markers option is omitted', async () => {
    const { client, calls } = clientWith('git@github.com:acme/repo.git');

    await client.publishPr(spec());
    await client.upsertIssue(issue());

    const prCreate = calls.find(
      (c) => c.args[1] === 'create' && c.args[0] === 'pr',
    )!;
    const prBody = argValue(prCreate.args, '--body');
    expect(prBody).toContain('<!-- forge:start -->');
    expect(prBody).toContain('<!-- forge:title: feat(a)%3A%20add%20a -->');
    expect(prBody).toContain('<!-- forge:end -->');

    const issueCreate = calls.find(
      (c) => c.args[1] === 'create' && c.args[0] === 'issue',
    )!;
    const issueBody = argValue(issueCreate.args, '--body');
    expect(issueBody).toContain('<!-- forge:start -->');
    expect(issueBody).toContain('<!-- forge:issue:order-1 -->');
    expect(issueBody).toContain('<!-- forge:end -->');
  });

  it('updates genba:* PR and issue markers in place while keeping human text and hand-edited title', async () => {
    const existingPrBody = [
      'Human intro',
      '',
      '<!-- genba:start -->',
      '<!-- genba:title: Old%20title -->',
      'Old managed PR text',
      '<!-- genba:end -->',
      '',
      'Human outro',
    ].join('\n');
    const existingIssueBody = [
      'Triage notes',
      '',
      '<!-- genba:start -->',
      '<!-- genba:title: Old%20issue -->',
      'Old reason',
      '',
      '<!-- genba:andon:order-1 -->',
      '<!-- genba:end -->',
    ].join('\n');

    const { port, calls } = scriptedProcess((call) => {
      const cmd = call.args.slice(0, 2).join(' ');
      if (call.command === 'git')
        return gitReplies('git@github.com:acme/repo.git')(call);
      if (cmd === 'pr list') {
        return ok(
          JSON.stringify([
            {
              number: 7,
              url: PR_URL,
              isDraft: false,
              title: 'Human edited title',
              body: existingPrBody,
            },
          ]),
        );
      }
      if (cmd === 'issue list') {
        return ok(
          JSON.stringify([
            {
              number: 12,
              url: 'https://github.com/acme/repo/issues/12',
              title: 'Human issue title',
              body: existingIssueBody,
            },
          ]),
        );
      }
      if (call.args[0] === 'api') return ok('{}');
      throw new Error(`unexpected: ${call.command} ${call.args.join(' ')}`);
    });

    const client = createForge({
      process: port,
      fs: createNodeFs(),
      config: { markers: { prefix: 'genba', issueLabel: 'andon' } },
    });

    const prResult = await client.publishPr(spec({ body: 'Updated PR text' }));
    const issueResult = await client.upsertIssue(
      issue({ body: 'Updated reason' }),
    );

    expect(prResult.warnings).toEqual([]);
    expect(issueResult.warnings).toEqual([]);

    const prPatch = calls.find(
      (c) => c.args[0] === 'api' && c.args[1]?.includes('pulls/7'),
    )!;
    expect(rawField(prPatch.args, 'title')).toBe('Human edited title');
    const updatedPrBody = rawField(prPatch.args, 'body')!;
    expect(updatedPrBody).toContain('Human intro');
    expect(updatedPrBody).toContain('Human outro');
    expect(updatedPrBody).toContain('<!-- genba:start -->');
    expect(updatedPrBody).toContain('Updated PR text');
    expect(updatedPrBody).toContain('<!-- genba:end -->');

    const issuePatch = calls.find(
      (c) => c.args[0] === 'api' && c.args[1]?.includes('issues/12'),
    )!;
    expect(rawField(issuePatch.args, 'title')).toBe('Human issue title');
    const updatedIssueBody = rawField(issuePatch.args, 'body')!;
    expect(updatedIssueBody).toContain('Triage notes');
    expect(updatedIssueBody).toContain('<!-- genba:andon:order-1 -->');
    expect(updatedIssueBody).toContain('Updated reason');
  });

  it('leaves body unchanged and returns prefix warning when genba:* markers are broken', async () => {
    const { port, calls } = scriptedProcess((call) => {
      const cmd = call.args.slice(0, 2).join(' ');
      if (call.command === 'git')
        return gitReplies('https://gitlab.com/acme/repo.git')(call);
      if (cmd === 'mr list') {
        return ok(
          JSON.stringify([
            {
              iid: 3,
              web_url: MR_URL,
              draft: false,
              title: 'feat(a): add a',
              description: 'Human deleted the end marker <!-- genba:start -->',
            },
          ]),
        );
      }
      if (cmd === 'mr update') return ok();
      throw new Error(`unexpected: ${call.command} ${call.args.join(' ')}`);
    });

    const client = createForge({
      process: port,
      fs: createNodeFs(),
      config: { markers: { prefix: 'genba', issueLabel: 'andon' } },
    });

    const result = await client.publishPr(spec());

    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('genba markers are missing or broken');
    const mrUpdate = calls.find((c) => c.args[1] === 'update')!;
    expect(mrUpdate.args).not.toContain('--description');
  });

  it('defaults issueLabel to issue when only markers.prefix is set', async () => {
    const { client, calls } = clientWith('git@github.com:acme/repo.git', {
      markers: { prefix: 'genba' },
    });

    await client.upsertIssue(issue());

    const issueCreate = calls.find(
      (c) => c.args[1] === 'create' && c.args[0] === 'issue',
    )!;
    const issueBody = argValue(issueCreate.args, '--body');
    expect(issueBody).toContain('<!-- genba:issue:order-1 -->');
  });

  it('delegates getPrDetails and mergePr through remoteAt', async () => {
    const gh = clientWith('git@github.com:acme/repo.git');
    const ghDetails = await gh.client.getPrDetails('/work/a', 7);
    await gh.client.mergePr('/work/a', 7);
    expect(ghDetails.number).toBe(7);
    expect(binariesUsed(gh.calls)).toContain('gh');

    const glab = clientWith('https://gitlab.com/acme/repo.git');
    const glabDetails = await glab.client.getPrDetails('/work/a', 3);
    await glab.client.mergePr('/work/a', 3);
    expect(glabDetails.number).toBe(3);
    expect(binariesUsed(glab.calls)).toContain('glab');
  });

  it('blocks createIssue and commentIssue when beforePublish throws', async () => {
    const { client, calls } = clientWith('git@github.com:acme/repo.git', {
      beforePublish: () => {
        throw new ForgeError('secret found');
      },
    });

    await expect(
      client.createIssue({
        cwd: '/work/a',
        title: 'Order',
        body: 'Secret body',
      }),
    ).rejects.toThrow('secret found');
    await expect(
      client.commentIssue('/work/a', 9, 'Secret comment'),
    ).rejects.toThrow('secret found');
    expect(calls.some((call) => call.command === 'gh')).toBe(false);
  });

  it('blocks closePr and setPrDraft when beforePublish throws', async () => {
    const { client, calls } = clientWith('git@github.com:acme/repo.git', {
      beforePublish: () => {
        throw new ForgeError('blocked');
      },
    });

    await expect(
      client.closePr('/work/a', 7, { comment: 'closing' }),
    ).rejects.toThrow('blocked');
    await expect(client.setPrDraft('/work/a', 7, true)).rejects.toThrow(
      'blocked',
    );
    expect(calls.some((call) => call.command === 'gh')).toBe(false);
  });

  it('delegates listPrs, closePr, and setPrDraft through remoteAt', async () => {
    const seen: unknown[] = [];
    const { client, calls } = clientWith('git@github.com:acme/repo.git', {
      beforePublish: (published) => {
        seen.push(published);
      },
    });

    expect(await client.listPrs('/work/a', { baseBranch: 'main' })).toEqual([]);
    await client.closePr('/work/a', 7, { comment: 'done' });
    await client.setPrDraft('/work/a', 7, false);

    expect(seen).toEqual([
      { cwd: '/work/a', prNumber: 7, comment: 'done' },
      { cwd: '/work/a', prNumber: 7, isDraft: false },
    ]);
    expect(binariesUsed(calls)).toContain('gh');
  });

  it('delegates listIssues, getIssue, createIssue, commentIssue, and setIssueLabels through remoteAt', async () => {
    const seen: unknown[] = [];
    const { client, calls } = clientWith('git@github.com:acme/repo.git', {
      beforePublish: (published) => {
        seen.push(published);
      },
    });

    expect(
      await client.listIssues('/work/a', { label: 'genba:order' }),
    ).toEqual([]);
    expect((await client.getIssue('/work/a', 9)).number).toBe(9);
    const created = await client.createIssue({
      cwd: '/work/a',
      title: 'Order',
      body: 'Body',
    });
    expect(created.number).toBe(9);
    await client.closeIssue('/work/a', 9);
    await client.commentIssue('/work/a', 9, 'Hello');
    expect(
      await client.setIssueLabels({
        cwd: '/work/a',
        issueNumber: 9,
        add: [{ name: 'genba:order', color: '1D76DB' }],
      }),
    ).toEqual([]);
    expect(seen).toEqual([
      { cwd: '/work/a', title: 'Order', body: 'Body' },
      { cwd: '/work/a', issueNumber: 9, body: 'Hello' },
    ]);
    expect(binariesUsed(calls)).toContain('gh');
  });
});
