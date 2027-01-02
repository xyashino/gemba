import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { createGembaProbeController } from '../core/gemba-probe.ts';
import {
  readSharedMachines,
  toSharedMachines,
} from '../../../shared/domain/gemba-machine.ts';
import { gembaCellLabel, isGembaAgent } from '../domain/gemba-agents.ts';
import {
  GLOBAL_DASHBOARD_SPACE_NAME,
  dashboardSpaceNameFor,
  isDashboardSpace,
  partitionMachineRows,
  resolveGembaDashboardTarget,
} from '../domain/gemba-spaces.ts';
import { isLockedGembaSpace } from '../../sheet-tabs-gemba/domain/tab-policy.ts';

const CURRENT_DIR = dirname(fileURLToPath(import.meta.url));
const UPSTREAM_SPACES_PATH = resolve(CURRENT_DIR, '../upstream/spaces.ts');
const MOCK_SPACES_STATE: { list: MockSpace[] } = { list: [] };
const MOCK_RUN = vi.fn();

type MockSpace = {
  id: string;
  name: string;
  machine?: string | null;
  folder?: string | null;
  active?: boolean;
  tabs?: Array<{ id: string; name: string }>;
};

type TimerCx = {
  timer: {
    after: (ms: number, cb: (nextCx: TimerCx) => void) => void;
  };
  flushNext: () => void;
};

type SpaceListConstructor = {
  prototype: {
    openDashboard: (cx: TimerCx) => void;
  };
};

vi.mock('herdr', () => ({
  spaces: () => MOCK_SPACES_STATE.list,
  machines: () => [],
  panes: () => [],
  run: MOCK_RUN,
  openOverlay: vi.fn(),
  exec: vi.fn(),
  hc: vi.fn(),
  shared: () => ({}),
  setShared: vi.fn(),
  watchFolder: vi.fn(),
  window: () => ({}),
  checking: () => false,
  layout: () => ({}),
  layoutOptions: () => ({}),
}));

vi.mock('gpui-kit', () => ({
  div: () => ({}),
  svg: () => ({}),
}));

vi.mock('gpui-base', () => ({
  v_flex: () => ({}),
  h_flex: () => ({}),
}));

const createTimerCx = (): TimerCx => {
  const scheduled: Array<(cx: TimerCx) => void> = [];
  const cx: TimerCx = {
    timer: {
      after: (_ms: number, cb: (nextCx: TimerCx) => void) => {
        scheduled.push(cb);
      },
    },
    flushNext: () => {
      const cb = scheduled.shift();
      if (cb) cb(cx);
    },
  };
  return cx;
};

const loadSpaceList = async (): Promise<SpaceListConstructor> => {
  const mod = (await import(UPSTREAM_SPACES_PATH)) as {
    SpaceList: SpaceListConstructor;
  };
  return mod.SpaceList;
};

describe('sheet-side-gemba and sheet-tabs-gemba domain & probe', () => {
  it('partitions solo, gemba cell, and active global or legacy dashboard spaces', () => {
    const result = partitionMachineRows([
      { w: { name: 'main-dev', active: false } },
      { w: { name: 'genba:repo:cell-1', active: false } },
      { w: { name: GLOBAL_DASHBOARD_SPACE_NAME, active: true } },
    ]);

    expect(result.soloRows.map((r) => r.w.name)).toEqual(['main-dev']);
    expect(result.gembaRows.map((r) => r.w.name)).toEqual([
      'genba:repo:cell-1',
    ]);
    expect(result.dashboardActive).toBe(true);
    expect(dashboardSpaceNameFor()).toBe('gemba:dashboard');
    expect(isDashboardSpace('gemba:dashboard')).toBe(true);
    expect(isDashboardSpace('genba:repo:dashboard')).toBe(true);
    expect(isDashboardSpace('genba:repo:cell-1')).toBe(false);
    expect(isDashboardSpace('main-dev')).toBe(false);
  });

  it('keeps dashboardActive false when a non-dashboard space is active', () => {
    const result = partitionMachineRows([
      { w: { name: 'main-dev', active: true } },
      { w: { name: GLOBAL_DASHBOARD_SPACE_NAME, active: false } },
    ]);

    expect(result.soloRows.map((r) => r.w.name)).toEqual(['main-dev']);
    expect(result.gembaRows).toEqual([]);
    expect(result.dashboardActive).toBe(false);
  });

  it('opens existing global dashboard space and selects its dashboard tab', async () => {
    const SpaceList = await loadSpaceList();
    MOCK_RUN.mockReset();
    MOCK_SPACES_STATE.list = [
      {
        id: 's-dash',
        name: GLOBAL_DASHBOARD_SPACE_NAME,
        machine: null,
        tabs: [
          { id: 't-other', name: 'shell' },
          { id: 't-dash', name: 'dashboard' },
        ],
      },
    ];
    const spaceList = Object.create(SpaceList.prototype) as {
      openDashboard: (cx: TimerCx) => void;
    };

    spaceList.openDashboard(createTimerCx());

    expect(MOCK_RUN).toHaveBeenNthCalledWith(1, 'space.select', {
      id: 's-dash',
    });
    expect(MOCK_RUN).toHaveBeenNthCalledWith(2, 'tab.select', {
      id: 't-dash',
    });
    expect(MOCK_RUN).toHaveBeenCalledTimes(2);
  });

  it('attaches gemba-dashboard tab without closing when existing dashboard space has no tabs', async () => {
    const SpaceList = await loadSpaceList();
    MOCK_RUN.mockReset();
    MOCK_SPACES_STATE.list = [
      {
        id: 's-dash',
        name: GLOBAL_DASHBOARD_SPACE_NAME,
        machine: null,
        folder: '/srv/local',
        tabs: [],
      },
    ];
    const spaceList = Object.create(SpaceList.prototype) as {
      openDashboard: (cx: TimerCx) => void;
    };

    spaceList.openDashboard(createTimerCx());

    expect(MOCK_RUN).toHaveBeenNthCalledWith(1, 'space.select', {
      id: 's-dash',
    });
    expect(MOCK_RUN).toHaveBeenNthCalledWith(2, 'tab.new', {
      name: 'dashboard',
      space: 's-dash',
      mod: 'gemba-dashboard',
      props: { machine: null, cwd: '/srv/local' },
    });
    expect(MOCK_RUN).toHaveBeenCalledTimes(2);
  });

  it('waits strictly for gemba:dashboard and ignores unrelated newly created spaces', async () => {
    const SpaceList = await loadSpaceList();
    MOCK_RUN.mockReset();
    MOCK_SPACES_STATE.list = [{ id: 's-1', name: 'main-dev', machine: null }];
    const spaceList = Object.create(SpaceList.prototype) as {
      openDashboard: (cx: TimerCx) => void;
    };
    const cx = createTimerCx();

    spaceList.openDashboard(cx);
    expect(MOCK_RUN).toHaveBeenCalledWith('space.new', {
      name: GLOBAL_DASHBOARD_SPACE_NAME,
    });

    MOCK_SPACES_STATE.list = [
      ...MOCK_SPACES_STATE.list,
      {
        id: 's-unrelated',
        name: 'user-new-space',
        machine: null,
        tabs: [{ id: 't-u', name: 'shell' }],
      },
    ];
    cx.flushNext();
    expect(MOCK_RUN).toHaveBeenCalledTimes(1);

    MOCK_SPACES_STATE.list = [
      ...MOCK_SPACES_STATE.list,
      {
        id: 's-dash',
        name: GLOBAL_DASHBOARD_SPACE_NAME,
        machine: null,
        folder: '/home/dev',
        tabs: [{ id: 't-init', name: 'shell' }],
      },
    ];
    cx.flushNext();

    expect(MOCK_RUN).toHaveBeenNthCalledWith(2, 'tab.new', {
      name: 'dashboard',
      space: 's-dash',
      mod: 'gemba-dashboard',
      props: { machine: null, cwd: '/home/dev' },
    });
    expect(MOCK_RUN).toHaveBeenNthCalledWith(3, 'tab.close', {
      id: 't-init',
    });
  });

  it('removes per-machine gemba triggers and legacy genba-dashboard references from spaces', () => {
    const source = readFileSync(UPSTREAM_SPACES_PATH, 'utf8');

    expect(source).not.toContain('gembaTrigger');
    expect(source).not.toContain('machine-gemba-');
    expect(source).not.toContain('!beforeIds.has');
    expect(source).not.toContain('genba-dashboard');
  });

  it('identifies gemba agents and locked gemba tab spaces', () => {
    const terms = new Map([
      ['t1', { address: 't1', labels: { genba: 'true' } }],
    ]);
    expect(isGembaAgent({ space_name: 'genba:repo:cell-2' }, terms)).toBe(true);
    expect(isGembaAgent({ space_name: 'other', address: 't1' }, terms)).toBe(
      true,
    );
    expect(isGembaAgent({ space_name: 'other', address: 't2' }, terms)).toBe(
      false,
    );
    expect(gembaCellLabel('genba:repo:cell-2')).toBe('cell-2');
    expect(isLockedGembaSpace('genba:repo:cell-2')).toBe(true);
    expect(isLockedGembaSpace('normal-space')).toBe(false);
  });

  it('re-probes gemba availability after failure until available then caches true', async () => {
    const execFn = vi
      .fn()
      .mockResolvedValueOnce({ code: 127, stdout: '', stderr: 'not found' })
      .mockResolvedValueOnce({ code: 127, stdout: '', stderr: 'not found' })
      .mockResolvedValueOnce({ code: 0, stdout: '0.1.1\n', stderr: '' });
    const notify = vi.fn();
    const probe = createGembaProbeController(execFn);

    await probe.probe(null, notify);
    expect(probe.hasGemba(null, [])).toBe(false);

    await probe.probe(null, notify);
    expect(probe.hasGemba(null, [])).toBe(true);

    await probe.probe(null, notify);
    expect(execFn).toHaveBeenCalledTimes(3);
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('falls back to ~/.local/bin/gc when gc is missing from PATH', async () => {
    const execFn = vi
      .fn()
      .mockResolvedValueOnce({ code: 127, stdout: '', stderr: 'not found' })
      .mockResolvedValueOnce({ code: 0, stdout: '0.1.1\n', stderr: '' });
    const notify = vi.fn();
    const probe = createGembaProbeController(execFn);

    await probe.probe('vps-1', notify);

    expect(probe.hasGemba('vps-1', [])).toBe(true);
    expect(execFn).toHaveBeenNthCalledWith(1, 'gc', ['--version'], {
      on: 'vps-1',
      timeout: 5000,
    });
    expect(execFn).toHaveBeenNthCalledWith(
      2,
      'sh',
      ['-c', '"$HOME/.local/bin/gc" --version'],
      { on: 'vps-1', timeout: 5000 },
    );
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('falls back to ~/.local/bin/gc when PATH exec throws', async () => {
    const execFn = vi
      .fn()
      .mockRejectedValueOnce(new Error('ENOENT'))
      .mockResolvedValueOnce({ code: 0, stdout: '0.1.1\n', stderr: '' });
    const notify = vi.fn();
    const probe = createGembaProbeController(execFn);

    await probe.probe(null, notify);

    expect(probe.hasGemba(null, [])).toBe(true);
    expect(execFn).toHaveBeenNthCalledWith(
      2,
      'sh',
      ['-c', '"$HOME/.local/bin/gc" --version'],
      { timeout: 5000 },
    );
  });

  it('resolves dashboard target from active space, local fallback, then first connected machine with gemba', () => {
    const activeTarget = resolveGembaDashboardTarget(
      [
        {
          name: 'local-app',
          active: false,
          machine: null,
          folder: '/tmp/local',
        },
        {
          name: 'remote-app',
          active: true,
          machine: 'vps-1',
          folder: '/srv/app',
        },
      ],
      [{ name: 'vps-1', state: 'connected' }],
      (m) => m === null || m === 'vps-1',
    );
    expect(activeTarget).toEqual({ machine: 'vps-1', folder: '/srv/app' });

    const localFallback = resolveGembaDashboardTarget(
      [
        { name: 'local-app', active: false, machine: null, folder: '/tmp/loc' },
        {
          name: 'no-gemba',
          active: true,
          machine: 'vps-2',
          folder: '/srv/other',
        },
      ],
      [{ name: 'vps-2', state: 'connected' }],
      (m) => m === null,
    );
    expect(localFallback).toEqual({ machine: null, folder: '/tmp/loc' });

    const connectedFallback = resolveGembaDashboardTarget(
      [
        { name: 'local-app', active: true, machine: null, folder: '/tmp/loc' },
        {
          name: 'remote-app',
          active: false,
          machine: 'vps-3',
          folder: '/srv/genba',
        },
      ],
      [
        { name: 'vps-off', state: 'unreachable' },
        { name: 'vps-3', state: 'connected' },
      ],
      (m) => m === 'vps-off' || m === 'vps-3',
    );
    expect(connectedFallback).toEqual({
      machine: 'vps-3',
      folder: '/srv/genba',
    });

    const unprobedFallback = resolveGembaDashboardTarget(
      [{ name: 'local-app', active: true, machine: null, folder: '/tmp/loc' }],
      [],
      () => false,
    );
    expect(unprobedFallback).toEqual({ machine: null, folder: '/tmp/loc' });
  });

  it('projects non-sensitive shared machine entries including reconnecting state and hasGemba', () => {
    const rawMachines = [
      {
        name: 'vps-1',
        target: 'user@vps-1',
        via: true,
        state: 'connected',
        token: 'must-never-leak',
        secret: 'hidden',
      },
      {
        name: 'vps-2',
        target: 'vps-2',
        state: 'needs_login',
        why: 'auth expired',
      },
      {
        name: 'vps-3',
        target: 'vps-3',
        state: 'unreachable',
        why: 'timeout',
      },
    ];
    const reconnecting = {
      'vps-3': { busy: true },
      'vps-4': { busy: false },
    };

    const published = toSharedMachines(
      rawMachines,
      reconnecting,
      (m) => m === 'vps-1',
    );
    expect(published).toEqual([
      {
        name: 'vps-1',
        target: 'user@vps-1',
        via: true,
        state: 'connected',
        hasGemba: true,
      },
      {
        name: 'vps-2',
        target: 'vps-2',
        state: 'needs_login',
        why: 'auth expired',
        hasGemba: false,
      },
      {
        name: 'vps-3',
        target: 'vps-3',
        state: 'reconnecting',
        why: 'timeout',
        hasGemba: false,
      },
      {
        name: 'vps-4',
        target: null,
        state: 'reconnecting',
        hasGemba: false,
      },
    ]);

    const serialized = JSON.stringify(published);
    expect(serialized).not.toContain('token');
    expect(serialized).not.toContain('secret');
    expect(serialized).not.toContain('must-never-leak');

    expect(readSharedMachines(published)).toEqual(published);
    expect(readSharedMachines(null)).toEqual([]);
    expect(readSharedMachines([{ name: 'bad', state: 'unknown' }])).toEqual([]);
  });
});
