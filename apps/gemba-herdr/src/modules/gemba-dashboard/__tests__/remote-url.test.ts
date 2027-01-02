import { describe, expect, it } from 'vitest';
import { createEmptyMachineSession } from '../domain/models.ts';
import {
  machineEligibilityOf,
  matchProjectByRemoteUrl,
  normalizeRemoteUrl,
} from '../domain/remote-url.ts';

describe('remote-url matching and machine eligibility', () => {
  it('normalizes SSH, HTTPS, and trailing .git remote URLs consistently', () => {
    expect(normalizeRemoteUrl('git@github.com:xyashino/gemba.git')).toBe(
      'github.com/xyashino/gemba',
    );
    expect(normalizeRemoteUrl('ssh://git@github.com/xyashino/gemba.git')).toBe(
      'github.com/xyashino/gemba',
    );
    expect(normalizeRemoteUrl('https://github.com/Xyashino/Gemba/')).toBe(
      'github.com/xyashino/gemba',
    );
    expect(
      normalizeRemoteUrl('https://user:tok@gitlab.com/org/sub/repo.git'),
    ).toBe('gitlab.com/org/sub/repo');
    expect(normalizeRemoteUrl('')).toBeNull();
    expect(normalizeRemoteUrl('not-a-url')).toBeNull();
  });

  it('matches projectId by normalized remote URL instead of cwd', () => {
    const projects = [
      {
        id: 'proj-other',
        name: 'other',
        adapter: 'git-forge',
        rootPath: '/srv/other',
        maxCells: 1,
        remoteUrl: 'https://github.com/xyashino/other.git',
      },
      {
        id: 'proj-gemba-vps',
        name: 'gemba',
        adapter: 'git-forge',
        rootPath: '/different/vps/path',
        maxCells: 2,
        configJson: { remoteUrl: 'https://github.com/xyashino/gemba/' },
      },
    ];

    const matched = matchProjectByRemoteUrl(
      projects,
      'git@github.com:xyashino/gemba.git',
    );
    expect(matched?.id).toBe('proj-gemba-vps');
    expect(
      matchProjectByRemoteUrl(projects, 'git@github.com:xyashino/missing.git'),
    ).toBeNull();
  });

  it('reports clear ineligibility reasons for offline, no_daemon, needs_login, missing local clone, and unregistered repo', () => {
    const base = createEmptyMachineSession({ machine: 'vps-1', cwd: null });
    const remote = 'git@github.com:xyashino/gemba.git';

    expect(machineEligibilityOf(base, remote, false)).toMatchObject({
      eligible: false,
      reason: 'repo not cloned locally',
    });

    expect(
      machineEligibilityOf(
        {
          ...base,
          connection: { state: 'machine_offline', reason: 'timeout' },
        },
        remote,
      ),
    ).toMatchObject({ eligible: false, reason: 'offline' });

    expect(
      machineEligibilityOf(
        { ...base, connection: { state: 'no_daemon' } },
        remote,
      ),
    ).toMatchObject({ eligible: false, reason: 'no_daemon' });

    expect(
      machineEligibilityOf(
        { ...base, connection: { state: 'needs_login', command: 'ssh vps-1' } },
        remote,
      ),
    ).toMatchObject({ eligible: false, reason: 'needs_login' });

    expect(
      machineEligibilityOf(
        {
          ...base,
          connection: { state: 'live', seq: 1, activity: 'streaming' },
          projects: [],
        },
        remote,
      ),
    ).toMatchObject({ eligible: false, reason: 'repo not registered' });

    const eligible = machineEligibilityOf(
      {
        ...base,
        version: '0.9.1',
        host: 'vps-eu',
        connection: { state: 'live', seq: 3, activity: 'streaming' },
        orders: [
          { slug: 'a', status: 'running' },
          { slug: 'b', status: 'queued' },
          { slug: 'c', status: 'queued' },
        ],
        projects: [
          {
            id: 'vps-proj-1',
            name: 'gemba',
            adapter: 'git-forge',
            rootPath: '/srv/gemba',
            maxCells: 2,
            remoteUrl: 'https://github.com/xyashino/gemba.git',
          },
        ],
      },
      remote,
    );
    expect(eligible).toMatchObject({
      eligible: true,
      reason: null,
      projectId: 'vps-proj-1',
      projectName: 'gemba',
      version: '0.9.1',
      runningCount: 1,
      queuedCount: 2,
      host: 'vps-eu',
    });

    const fallbackWithoutRemoteUrl = machineEligibilityOf(
      {
        ...base,
        host: 'factory-vps',
        connection: { state: 'live', seq: 2, activity: 'streaming' },
        projects: [
          {
            id: 'default',
            name: 'default',
            adapter: 'git-forge',
            rootPath: '__default__',
            maxCells: 1,
            configJson: null,
          },
          {
            id: 'proj-07608ffe',
            name: 'genba',
            adapter: 'git-forge',
            rootPath: '/home/xyashino/genba',
            maxCells: 1,
            configJson: null,
          },
        ],
      },
      'https://github.com/xyashino/gemba.git',
    );
    expect(fallbackWithoutRemoteUrl).toMatchObject({
      eligible: true,
      reason: null,
      projectId: 'proj-07608ffe',
      projectName: 'genba',
      host: 'factory-vps',
    });
  });
});
