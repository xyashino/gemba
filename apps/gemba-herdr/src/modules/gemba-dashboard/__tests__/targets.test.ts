import { describe, expect, it } from 'vitest';
import {
  discoverTargets,
  formatTargetLabel,
  groupTargetsByMachine,
  isSameTarget,
  resolveLocalRepoCwd,
} from '../domain/targets.ts';

describe('discoverTargets', () => {
  it('deduplicates targets by machine and folder and skips spaces without folders', () => {
    const discovered = discoverTargets([
      { machine: null, folder: '/home/dev/gemba' },
      { machine: '', folder: '/home/dev/gemba' },
      { machine: 'remote-a', folder: '/srv/app' },
      { machine: 'remote-a', folder: '/srv/app' },
      { machine: null, folder: null },
      { machine: 'remote-b', folder: '   ' },
    ]);

    expect(discovered).toEqual([
      { machine: null, cwd: '/home/dev/gemba', label: 'gemba' },
      { machine: 'remote-a', cwd: '/srv/app', label: 'app' },
    ]);
  });

  it('sorts local targets first then remote machines alphabetically with folder basename labels', () => {
    const discovered = discoverTargets([
      { machine: 'zeta', folder: '/srv/beta/' },
      { machine: 'alpha', folder: 'C:\\work\\repo-one\\' },
      { machine: null, folder: '/work/z-repo' },
      { machine: null, folder: '/work/a-repo' },
    ]);

    expect(discovered).toEqual([
      { machine: null, cwd: '/work/a-repo', label: 'a-repo' },
      { machine: null, cwd: '/work/z-repo', label: 'z-repo' },
      { machine: 'alpha', cwd: 'C:\\work\\repo-one\\', label: 'repo-one' },
      { machine: 'zeta', cwd: '/srv/beta/', label: 'beta' },
    ]);
  });

  it('groups discovered targets by machine with readable labels', () => {
    const groups = groupTargetsByMachine(
      discoverTargets([
        { machine: 'remote-a', folder: '/srv/api' },
        { machine: null, folder: '/home/dev/gemba' },
        { machine: 'remote-a', folder: '/srv/web' },
      ]),
    );

    expect(groups).toEqual([
      {
        machine: null,
        label: 'This computer',
        targets: [{ machine: null, cwd: '/home/dev/gemba', label: 'gemba' }],
      },
      {
        machine: 'remote-a',
        label: 'remote-a',
        targets: [
          { machine: 'remote-a', cwd: '/srv/api', label: 'api' },
          { machine: 'remote-a', cwd: '/srv/web', label: 'web' },
        ],
      },
    ]);
  });

  it('formats active target labels and compares targets by machine and cwd', () => {
    expect(formatTargetLabel({ machine: null, cwd: '/home/dev/gemba' })).toBe(
      'This computer · gemba',
    );
    expect(formatTargetLabel({ machine: 'box-1', cwd: null })).toBe('box-1');
    expect(
      isSameTarget(
        { machine: null, cwd: '/repo' },
        { machine: '', cwd: '/repo' },
      ),
    ).toBe(true);
    expect(
      isSameTarget(
        { machine: 'box-1', cwd: '/repo' },
        { machine: 'box-2', cwd: '/repo' },
      ),
    ).toBe(false);
  });

  it('resolves local repo cwd from registered git-forge project before tab fallback', () => {
    expect(
      resolveLocalRepoCwd(
        [
          { adapter: 'git-forge', rootPath: '__default__' },
          { adapter: 'dir', rootPath: '/home/dev/notes' },
          { adapter: 'git-forge', rootPath: '/home/dev/workspace/genba' },
        ],
        [
          { machine: null, name: 'main-genba', folder: '/home/dev' },
          { machine: 'vps-1', name: 'genba:1', folder: '/srv/genba' },
        ],
        '/home/dev',
      ),
    ).toBe('/home/dev/workspace/genba');

    expect(
      resolveLocalRepoCwd(
        [],
        [
          { machine: null, name: 'main-genba', folder: '/home/dev' },
          {
            machine: null,
            name: 'genba:genba-a55cab:cell-1',
            folder: '/home/dev/workspace/genba',
          },
        ],
        '/home/dev',
      ),
    ).toBe('/home/dev/workspace/genba');

    expect(resolveLocalRepoCwd([], [], '/home/dev/fallback')).toBe(
      '/home/dev/fallback',
    );
  });
});
