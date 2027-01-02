import type { ForgeControlPort } from '@repo/fleet/ports/forge-control.port';
import type { ForgeIssue, ForgePrSummary, PrCheck } from '@repo/forge/types';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { createForgeControl } from '../forge-control.adapter.ts';
import { createRepoRegistry } from '../repo-registry.ts';
import { UnknownRepoError } from '../types.ts';
import type { ForgePort, RebaseRunnerPort, RepoBinding } from '../types.ts';

const REPO_KEY = 'github.com/acme/genba';

const makeBinding = (overrides: Partial<RepoBinding> = {}): RepoBinding => ({
  repoKey: REPO_KEY,
  repoPath: '/repos/genba',
  remoteUrl: 'https://github.com/acme/genba.git',
  ...overrides,
});

const makeIssue = (overrides: Partial<ForgeIssue> = {}): ForgeIssue => ({
  number: 42,
  url: 'https://github.com/acme/genba/issues/42',
  title: 'Add forge control',
  body: '---\nslug: add-forge-control\nline: fast\npriority: high\nparent: parent-order\nplan: plan-1\n---\nDetails',
  state: 'open',
  labels: ['genba:order', 'genba:host:vps-1', 'genba:queued'],
  updatedAt: '2027-01-02T10:00:00Z',
  ...overrides,
});

const makePr = (overrides: Partial<ForgePrSummary> = {}): ForgePrSummary => ({
  number: 101,
  url: 'https://github.com/acme/genba/pull/101',
  title: 'feat(forge): control adapter',
  state: 'open',
  isDraft: false,
  mergeable: 'mergeable',
  headBranch: 'feat/add-forge-control',
  baseBranch: 'main',
  updatedAt: '2027-01-02T11:00:00Z',
  ...overrides,
});

const makeForge = (overrides: Partial<ForgePort> = {}): ForgePort => ({
  listIssues: vi.fn(async () => [makeIssue()]),
  getIssue: vi.fn(async () => makeIssue()),
  setIssueLabels: vi.fn(async () => []),
  listPrs: vi.fn(async () => [makePr()]),
  getPrChecks: vi.fn(async () => [{ name: 'ci', outcome: 'passing' as const }]),
  ...overrides,
});

const makeRebaseRunner = (
  overrides: Partial<RebaseRunnerPort> = {},
): RebaseRunnerPort => ({
  runRebase: vi.fn(async () => ({ status: 'rebased' as const })),
  ...overrides,
});

describe('createForgeControl', () => {
  it('satisfies ForgeControlPort public interface', () => {
    const control = createForgeControl({
      resolveRepo: () => null,
      createForgeForRepo: () => makeForge(),
      rebaseRunner: makeRebaseRunner(),
    });

    expectTypeOf(control).toMatchTypeOf<ForgeControlPort>();
  });

  it('throws UnknownRepoError when repoKey is unregistered', async () => {
    const control = createForgeControl({
      resolveRepo: () => null,
      createForgeForRepo: () => makeForge(),
      rebaseRunner: makeRebaseRunner(),
    });

    await expect(control.listInbox('github.com/missing/repo')).rejects.toThrow(
      UnknownRepoError,
    );
  });

  it('maps inbox order issues with frontmatter, claim labels, and per-issue parse errors', async () => {
    const forge = makeForge({
      listIssues: vi.fn(async () => [
        makeIssue(),
        makeIssue({
          number: 99,
          title: 'Broken frontmatter',
          body: '---\nslug: INVALID SLUG!!!\n---\nBad',
          labels: ['genba:order', 'genba:plan:plan-x'],
        }),
      ]),
    });
    const registry = createRepoRegistry([makeBinding()]);
    const control = createForgeControl({
      resolveRepo: (key) => registry.resolve(key),
      createForgeForRepo: () => forge,
      rebaseRunner: makeRebaseRunner(),
    });

    const inbox = await control.listInbox(REPO_KEY);

    expect(inbox).toHaveLength(2);
    expect(inbox[0]).toMatchObject({
      repoKey: REPO_KEY,
      issueNumber: 42,
      slug: 'add-forge-control',
      line: 'fast',
      priority: 'high',
      parentSlug: 'parent-order',
      planId: 'plan-1',
      host: 'vps-1',
      status: 'queued',
      error: null,
    });
    expect(inbox[1]).toMatchObject({
      repoKey: REPO_KEY,
      issueNumber: 99,
      slug: '99-broken-frontmatter',
      planId: 'plan-x',
    });
    expect(inbox[1]?.error).toBeTruthy();
  });

  it('normalizes open PRs and aggregates CI checks for order branches only', async () => {
    const checksByPr = new Map<number, PrCheck[] | Error>([
      [101, [{ name: 'test', outcome: 'passing' }]],
      [
        102,
        [
          { name: 'lint', outcome: 'pending' },
          { name: 'test', outcome: 'failing' },
        ],
      ],
      [103, [{ name: 'build', outcome: 'pending' }]],
      [104, []],
      [105, new Error('gh api failed')],
    ]);
    const forge = makeForge({
      listPrs: vi.fn(async () => [
        makePr({ number: 101, headBranch: 'feat/passing-order' }),
        makePr({
          number: 102,
          headBranch: 'fix/failing-order',
          mergeable: 'conflicting',
        }),
        makePr({ number: 103, headBranch: 'genba/pending-order' }),
        makePr({ number: 104, headBranch: 'chore/no-checks-order' }),
        makePr({ number: 105, headBranch: 'refactor/error-checks-order' }),
        makePr({ number: 106, headBranch: 'dependabot/npm' }),
      ]),
      getPrChecks: vi.fn(async (_cwd, prNumber) => {
        const entry = checksByPr.get(prNumber);
        if (entry instanceof Error) throw entry;
        return entry ?? [];
      }),
    });
    const control = createForgeControl({
      resolveRepo: () => makeBinding(),
      createForgeForRepo: () => forge,
      rebaseRunner: makeRebaseRunner(),
    });

    const prs = await control.listOpenPrs(REPO_KEY);
    const checks = await control.getChecks(REPO_KEY);

    expect(prs[1]?.mergeable).toBe('conflicting');
    expect(prs[5]?.orderSlug).toBeNull();
    expect(checks).toEqual([
      {
        repoKey: REPO_KEY,
        slug: 'passing-order',
        prNumber: 101,
        state: 'passing',
      },
      {
        repoKey: REPO_KEY,
        slug: 'failing-order',
        prNumber: 102,
        state: 'failing',
      },
      {
        repoKey: REPO_KEY,
        slug: 'pending-order',
        prNumber: 103,
        state: 'pending',
      },
      {
        repoKey: REPO_KEY,
        slug: 'no-checks-order',
        prNumber: 104,
        state: 'none',
      },
      {
        repoKey: REPO_KEY,
        slug: 'error-checks-order',
        prNumber: 105,
        state: 'unknown',
      },
    ]);
  });

  it('returns already_locked without mutating labels on lock contention', async () => {
    const forge = makeForge();
    const control = createForgeControl({
      resolveRepo: () => makeBinding(),
      createForgeForRepo: () => forge,
      acquireLock: vi.fn(async () => 'already_locked' as const),
      rebaseRunner: makeRebaseRunner(),
    });

    const outcome = await control.claimAndLabel({
      repoKey: REPO_KEY,
      issueNumber: 42,
      host: 'vps-1',
      planId: 'plan-1',
      lockRef: 'refs/genba/locks/order-42',
    });

    expect(outcome).toEqual({
      status: 'already_locked',
      lockRef: 'refs/genba/locks/order-42',
    });
    expect(forge.setIssueLabels).not.toHaveBeenCalled();
  });

  it('returns acquired with warnings when label update fails and invalidates inbox cache', async () => {
    const listIssues = vi.fn(async () => [makeIssue()]);
    const forge = makeForge({
      listIssues,
      setIssueLabels: vi.fn(async () => {
        throw new Error('rate limit');
      }),
    });
    const control = createForgeControl({
      resolveRepo: () => makeBinding(),
      createForgeForRepo: () => forge,
      acquireLock: vi.fn(async () => 'acquired' as const),
      rebaseRunner: makeRebaseRunner(),
      now: () => 0,
    });

    await control.listInbox(REPO_KEY);
    const outcome = await control.claimAndLabel({
      repoKey: REPO_KEY,
      issueNumber: 42,
      host: 'vps-1',
      planId: 'plan-1',
      lockRef: 'refs/genba/locks/order-42',
    });
    await control.listInbox(REPO_KEY);

    expect(outcome.status).toBe('acquired');
    if (outcome.status === 'acquired') {
      expect(outcome.warnings[0]).toContain('rate limit');
    }
    expect(listIssues).toHaveBeenCalledTimes(2);
  });

  it('releases claim idempotently, clears active labels, and invalidates inbox cache', async () => {
    const listIssues = vi.fn(async () => [makeIssue()]);
    const setIssueLabels = vi.fn(async () => []);
    const releaseLock = vi.fn(async () => undefined);
    const forge = makeForge({
      listIssues,
      getIssue: vi.fn(async () =>
        makeIssue({
          labels: [
            'genba:order',
            'genba:queued',
            'genba:running',
            'genba:host:vps-1',
            'genba:plan:plan-1',
          ],
        }),
      ),
      setIssueLabels,
    });
    const control = createForgeControl({
      resolveRepo: () => makeBinding(),
      createForgeForRepo: () => forge,
      releaseLock,
      rebaseRunner: makeRebaseRunner(),
      now: () => 0,
    });

    await control.listInbox(REPO_KEY);
    const result = await control.unlockClaim({
      repoKey: REPO_KEY,
      issueNumber: 42,
      lockRef: 'refs/genba/locks/order-42',
    });
    await control.listInbox(REPO_KEY);

    expect(result.warnings).toEqual([]);
    expect(releaseLock).toHaveBeenCalledWith(
      '/repos/genba',
      'refs/genba/locks/order-42',
    );
    expect(setIssueLabels).toHaveBeenCalledWith({
      cwd: '/repos/genba',
      issueNumber: 42,
      remove: [
        'genba:queued',
        'genba:running',
        'genba:blocked',
        'genba:host:vps-1',
      ],
    });
    expect(listIssues).toHaveBeenCalledTimes(2);
  });

  it('delegates rebasePr and invalidates openPrs and checks caches', async () => {
    const listPrs = vi.fn(async () => [makePr()]);
    const getPrChecks = vi.fn(async () => [
      { name: 'ci', outcome: 'passing' as const },
    ]);
    const rebaseRunner = makeRebaseRunner();
    const control = createForgeControl({
      resolveRepo: () => makeBinding(),
      createForgeForRepo: () => makeForge({ listPrs, getPrChecks }),
      rebaseRunner,
      now: () => 0,
    });

    await control.listOpenPrs(REPO_KEY);
    await control.getChecks(REPO_KEY);
    const outcome = await control.rebasePr({
      repoKey: REPO_KEY,
      slug: 'add-forge-control',
      prNumber: 101,
    });
    await control.listOpenPrs(REPO_KEY);
    await control.getChecks(REPO_KEY);

    expect(outcome).toEqual({ status: 'rebased' });
    expect(rebaseRunner.runRebase).toHaveBeenCalledWith({
      repoPath: '/repos/genba',
      slug: 'add-forge-control',
      prNumber: 101,
    });
    expect(listPrs).toHaveBeenCalledTimes(2);
    expect(getPrChecks).toHaveBeenCalledTimes(2);
  });

  it('shares cache across repoKey aliases and tags cached payloads with canonical binding.repoKey', async () => {
    const alias = 'https://github.com/acme/genba.git';
    const listIssues = vi.fn(async () => [makeIssue()]);
    const listPrs = vi.fn(async () => [
      makePr({ number: 101, headBranch: 'feat/passing-order' }),
      makePr({ number: 102, headBranch: 'fix/failing-order' }),
    ]);
    const getPrChecks = vi.fn(async (_cwd: string, prNumber: number) => {
      if (prNumber === 102) throw new Error('gh api failed');
      return [{ name: 'ci', outcome: 'passing' as const }];
    });
    const registry = createRepoRegistry([makeBinding()]);
    const control = createForgeControl({
      resolveRepo: (key) => registry.resolve(key),
      createForgeForRepo: () => makeForge({ listIssues, listPrs, getPrChecks }),
      rebaseRunner: makeRebaseRunner(),
      now: () => 0,
    });

    const aliasInbox = await control.listInbox(alias);
    const canonicalInbox = await control.listInbox(REPO_KEY);
    const aliasPrs = await control.listOpenPrs(alias);
    const canonicalPrs = await control.listOpenPrs(REPO_KEY);
    const aliasChecks = await control.getChecks(alias);
    const canonicalChecks = await control.getChecks(REPO_KEY);

    expect(listIssues).toHaveBeenCalledTimes(1);
    expect(listPrs).toHaveBeenCalledTimes(1);
    expect(getPrChecks).toHaveBeenCalledTimes(2);
    expect(aliasInbox[0]?.repoKey).toBe(REPO_KEY);
    expect(canonicalInbox[0]?.repoKey).toBe(REPO_KEY);
    expect(aliasPrs.every((pr) => pr.repoKey === REPO_KEY)).toBe(true);
    expect(canonicalPrs.every((pr) => pr.repoKey === REPO_KEY)).toBe(true);
    expect(aliasChecks).toEqual([
      {
        repoKey: REPO_KEY,
        slug: 'passing-order',
        prNumber: 101,
        state: 'passing',
      },
      {
        repoKey: REPO_KEY,
        slug: 'failing-order',
        prNumber: 102,
        state: 'unknown',
      },
    ]);
    expect(canonicalChecks).toEqual(aliasChecks);
  });

  it('collects warnings when unlockClaim fails to release lock and clear labels, and still invalidates inbox cache', async () => {
    const listIssues = vi.fn(async () => [makeIssue()]);
    const forge = makeForge({
      listIssues,
      getIssue: vi.fn(async () => {
        throw new Error('issue fetch failed');
      }),
    });
    const control = createForgeControl({
      resolveRepo: () => makeBinding(),
      createForgeForRepo: () => forge,
      releaseLock: vi.fn(async () => {
        throw new Error('network error');
      }),
      rebaseRunner: makeRebaseRunner(),
      now: () => 0,
    });

    await control.listInbox(REPO_KEY);
    const result = await control.unlockClaim({
      repoKey: REPO_KEY,
      issueNumber: 42,
      lockRef: 'refs/genba/locks/order-42',
    });
    await control.listInbox(REPO_KEY);

    expect(result.warnings).toHaveLength(2);
    expect(result.warnings[0]).toContain('network error');
    expect(result.warnings[1]).toContain('issue fetch failed');
    expect(listIssues).toHaveBeenCalledTimes(2);
  });

  it('deduplicates aliases in registry list() and removes all alias entries via remove()', () => {
    const registry = createRepoRegistry([
      makeBinding({
        repoKey: 'my-genba',
        remoteUrl: 'https://github.com/acme/genba.git',
      }),
    ]);

    expect(registry.resolve('my-genba')?.repoKey).toBe(REPO_KEY);
    expect(registry.resolve('https://github.com/acme/genba.git')?.repoKey).toBe(
      REPO_KEY,
    );
    expect(registry.list()).toHaveLength(1);
    expect(registry.remove('my-genba')).toBe(true);
    expect(registry.remove('my-genba')).toBe(false);
    expect(registry.resolve(REPO_KEY)).toBeNull();
    expect(registry.resolve('https://github.com/acme/genba.git')).toBeNull();
    expect(registry.list()).toEqual([]);
  });
});
