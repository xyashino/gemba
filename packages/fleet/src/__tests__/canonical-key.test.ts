import { describe, expect, it } from 'vitest';
import {
  issueCanonicalKey,
  normalizeRepoKey,
  orderCanonicalKey,
  prCanonicalKey,
  resolveCanonicalOrderKey,
} from '../domain/canonical-key.ts';

describe('canonical-key', () => {
  it('normalizes ssh, https, and ssh:// remotes to the same lowercase repo key', () => {
    const ssh = normalizeRepoKey('git@github.com:Org/Repo.git');
    const https = normalizeRepoKey('https://github.com/Org/Repo.git/');
    const sshScheme = normalizeRepoKey(
      'ssh://git@gitlab.com/Group/Sub/Repo.git',
    );

    expect(ssh).toBe('github.com/org/repo');
    expect(https).toBe('github.com/org/repo');
    expect(sshScheme).toBe('gitlab.com/group/sub/repo');
  });

  it('falls back to local-prefixed project name when remote URL is missing', () => {
    expect(normalizeRepoKey(null, ' My-Repo ')).toBe('local:my-repo');
    expect(normalizeRepoKey('   ', 'Demo')).toBe('local:demo');
    expect(normalizeRepoKey(undefined, undefined)).toBeNull();
  });

  it('builds repo-scoped PR, issue, and slug canonical keys', () => {
    const repoKey = 'github.com/org/repo';

    expect(prCanonicalKey(repoKey, 42)).toBe('github.com/org/repo#pr:42');
    expect(issueCanonicalKey(repoKey, 17)).toBe('github.com/org/repo#issue:17');
    expect(orderCanonicalKey(repoKey, 'add-auth')).toBe(
      'github.com/org/repo#slug:add-auth',
    );
  });

  it('prefers PR key, then issue key, then slug key', () => {
    const repoKey = 'github.com/org/repo';

    expect(
      resolveCanonicalOrderKey({
        repoKey,
        prNumber: 42,
        issueNumber: 17,
        slug: 'add-auth',
      }),
    ).toBe('github.com/org/repo#pr:42');
    expect(
      resolveCanonicalOrderKey({
        repoKey,
        prNumber: null,
        issueNumber: 17,
        slug: 'add-auth',
      }),
    ).toBe('github.com/org/repo#issue:17');
    expect(
      resolveCanonicalOrderKey({
        repoKey,
        prNumber: 0,
        issueNumber: 0,
        slug: 'add-auth',
      }),
    ).toBe('github.com/org/repo#slug:add-auth');
  });
});
