import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProcessAdapter } from '@repo/os-kit/process/spawn';
import type { ProcessPort } from '@repo/os-kit/ports/process.port';
import { createHerdrCoreRunner } from '../herdr-core.ts';
import type { HerdrCoreFactEvent } from '../herdr-core.ts';
import type {
  HerdrCoreEventHandlers,
  HerdrCoreRpcClient,
} from '../herdr-core-rpc.ts';
import { createRoutingRunner } from '../routing.ts';
import type { AgentStatusEvent, RunnerPort } from '../runner.port.ts';

type RpcCallRecord = {
  method: string;
  params?: Record<string, unknown>;
};

type FakeRpcController = {
  client: HerdrCoreRpcClient;
  calls: RpcCallRecord[];
  emitSnapshot: (seq: number, terminals: readonly unknown[]) => void;
  emitEvent: (
    type: string,
    terminal: string,
    seq: number,
    data?: Record<string, unknown>,
  ) => void;
  emitNotification: (method: string, params?: Record<string, unknown>) => void;
  dropEvents: () => void;
  setEventsConnected: (connected: boolean) => void;
  eventsStopped: () => boolean;
  closed: () => boolean;
  subscribeCount: () => number;
};

const createFakeRpc = (
  handler?: (
    method: string,
    params: Record<string, unknown> | undefined,
  ) => unknown | Promise<unknown>,
): FakeRpcController => {
  const calls: RpcCallRecord[] = [];
  let handlers: HerdrCoreEventHandlers | undefined;
  let connected = false;
  let stopped = false;
  let isClosed = false;
  let subscribes = 0;

  return {
    client: {
      call: async <T = unknown>(
        method: string,
        params?: Record<string, unknown>,
      ): Promise<T> => {
        calls.push({ method, params });
        if (handler !== undefined) {
          const override = await handler(method, params);
          if (override !== undefined) return override as T;
        }
        if (method === 'terminal.run') {
          const labels = params?.['labels'] as
            Record<string, string> | undefined;
          if (labels?.['herdr.tab'] === 'logs') {
            return { address: 'tlogs', state: 'live' } as T;
          }
          return { address: 't7', state: 'live' } as T;
        }
        if (method === 'terminal.list') {
          return { terminals: [], hidden_finished: 0, machines: [] } as T;
        }
        if (method === 'terminal.read') {
          return { text: '', complete: true, how: 'history', why: null } as T;
        }
        if (method === 'terminal.send') {
          return { turn: 0, started: true, status: 'idle', wait: null } as T;
        }
        if (method === 'terminal.interrupt') {
          return { outcome: 'stopped', key: 'ctrl+c' } as T;
        }
        if (method === 'terminal.kill') {
          return { address: params?.['terminal'], state: 'finished' } as T;
        }
        if (method === 'terminal.rm') {
          return { removed: params?.['terminal'] } as T;
        }
        return {} as T;
      },
      subscribe: (_labels, nextHandlers) => {
        subscribes += 1;
        stopped = false;
        connected = true;
        handlers = nextHandlers;
      },
      stopEvents: () => {
        stopped = true;
        connected = false;
      },
      isEventsConnected: () => connected,
      close: () => {
        isClosed = true;
        stopped = true;
        connected = false;
      },
    },
    calls,
    emitSnapshot: (seq, terminals) => {
      handlers?.onSnapshot(seq, terminals);
    },
    emitEvent: (type, terminal, seq, data = {}) => {
      handlers?.onNotification({
        method: 'event',
        params: { type, terminal, seq, data },
      });
    },
    emitNotification: (method, params) => {
      handlers?.onNotification({ method, params });
    },
    dropEvents: () => {
      connected = false;
      handlers?.onDisconnect?.();
    },
    setEventsConnected: (next) => {
      connected = next;
    },
    eventsStopped: () => stopped,
    closed: () => isClosed,
    subscribeCount: () => subscribes,
  };
};

const noHcProcess = (spawnedCommands: string[][] = []): ProcessPort => ({
  ...createProcessAdapter(),
  isAlive: () => true,
  isGroupAlive: () => false,
  signalGroup: () => undefined,
  run: async (command, args) => {
    spawnedCommands.push([command, ...args]);
    if (command === 'hc') {
      throw new Error(`unexpected hc CLI spawn: ${args.join(' ')}`);
    }
    return { exitCode: 0, stdout: '', stderr: '' };
  },
});

describe('herdr-core runner', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it('starts terminals directly via terminal.run without spec/pid/exit files or hc spawns', async () => {
    vi.stubEnv('GENBA_CELL_TOKEN', 'super-secret-token');
    vi.stubEnv('GENBA_DAEMON_URL', 'http://127.0.0.1:9999');
    vi.stubEnv('GITHUB_TOKEN', 'fake-github-token');
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-'));
    const buildDir = join(dir, 'build');
    const spawned: string[][] = [];
    const rpc = createFakeRpc((method, params) => {
      const labels = params?.['labels'] as Record<string, string> | undefined;
      if (method === 'terminal.run' && labels?.['herdr.tab'] !== 'logs') {
        return { address: 't7', pid: 4242, state: 'live' };
      }
      return undefined;
    });
    const runner = createHerdrCoreRunner({
      process: noHcProcess(spawned),
      repoRoot: dir,
      rpc: rpc.client,
    });

    const handle = await runner.start({
      command: 'claude',
      args: ['--model', 'sonnet'],
      cwd: dir,
      env: { FAKE_RUN_VAR: 'set' },
      logPath: join(buildDir, 'step.log'),
      pane: {
        workspace: 'my repo / cell 1',
        tab: 'Build:Add_Very-Long-Order-Slug-Name-Here!!!',
        logsCommand: 'genba logs',
      },
    });
    const waitPromise = runner.wait(handle);
    rpc.emitEvent('finished', 't7', 1, { exit_code: 0, reason: 'exited' });
    const outcome = await waitPromise;
    await runner.abort(handle);

    const runCall = rpc.calls.find(
      (call) =>
        call.method === 'terminal.run' &&
        (call.params?.['labels'] as Record<string, string> | undefined)?.[
          'herdr.tab'
        ] !== 'logs',
    );
    const params = runCall?.params as Record<string, unknown>;
    const env = params['env'] as Record<string, string>;
    const labels = params['labels'] as Record<string, string>;

    expect(params['argv']).toEqual(['claude', '--model', 'sonnet']);
    expect(params['cwd']).toBe(dir);
    expect(params['no_parent']).toBe(true);
    expect(params['no_notify']).toBe(true);
    expect(params['keep']).toBe(true);
    expect(params['size']).toEqual({ cols: 200, rows: 120 });
    expect(String(params['name'])).toMatch(/^[a-z0-9_-]{1,32}$/);
    expect(labels).toEqual({
      genba: 'true',
      genba_workspace: 'my-repo-/-cell-1',
      genba_tab: 'Build:Add_Very-Long-Order-Slug-Name-Here',
      'herdr.space': 'my-repo-/-cell-1',
      'herdr.tab': 'Build:Add_Very-Long-Order-Slug-Name-Here',
      where: 'my-repo-/-cell-1 / Build:Add_Very-Long-Order-Slug-Name-Here',
    });
    expect(env['FAKE_RUN_VAR']).toBe('set');
    expect(env).not.toHaveProperty('GENBA_CELL_TOKEN');
    expect(env).not.toHaveProperty('GENBA_DAEMON_URL');
    expect(env).not.toHaveProperty('GITHUB_TOKEN');
    expect(handle).toEqual({ id: 'hc-1', pid: 4242 });
    expect(outcome).toEqual({ exitCode: 0 });
    expect(spawned.some((entry) => entry[0] === 'hc')).toBe(false);
    expect(readdirSync(buildDir)).toEqual([]);
  });

  it('omits pid on RunHandle when terminal.run does not return a numeric pid', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-nopid-'));
    const rpc = createFakeRpc();
    const runner = createHerdrCoreRunner({
      process: noHcProcess(),
      repoRoot: dir,
      rpc: rpc.client,
    });

    const handle = await runner.start({
      command: 'echo',
      args: ['hi'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });
    expect(handle).toEqual({ id: 'hc-1' });
    expect('pid' in handle).toBe(false);
    await runner.abort(handle);
  });

  it('captures terminal output via terminal.read with 500 lines on wait', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-read-'));
    const rpc = createFakeRpc((method) => {
      if (method === 'terminal.read') {
        return {
          text: 'terminal transcript line\n',
          complete: true,
          how: 'history',
          why: null,
        };
      }
      return undefined;
    });
    const runner = createHerdrCoreRunner({
      process: noHcProcess(),
      repoRoot: dir,
      rpc: rpc.client,
    });
    const logPath = join(dir, 'build', 'step.log');

    const handle = await runner.start({
      command: 'echo',
      args: ['hello'],
      cwd: dir,
      env: {},
      logPath,
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });
    const waitPromise = runner.wait(handle);
    rpc.emitEvent('finished', 't7', 1, { exit_code: 0, reason: 'exited' });
    const outcome = await waitPromise;
    await runner.abort(handle);

    expect(outcome).toEqual({ exitCode: 0 });
    expect(readFileSync(logPath, 'utf8')).toBe('terminal transcript line\n');
    expect(rpc.calls).toContainEqual({
      method: 'terminal.read',
      params: { terminal: 't7', lines: 500 },
    });
  });

  it('kills terminal, captures screen, and stages terminal.rm on abort', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-abort-'));
    const order: string[] = [];
    const rpc = createFakeRpc((method, params) => {
      const labels = params?.['labels'] as Record<string, string> | undefined;
      if (method === 'terminal.run' && labels?.['herdr.tab'] !== 'logs') {
        return { address: 't7', pid: 99, state: 'live' };
      }
      if (method === 'terminal.kill') {
        order.push('rpc:kill:t7');
        return { address: 't7', state: 'finished' };
      }
      if (method === 'terminal.read') {
        order.push('rpc:read:t7');
        return {
          text: 'stopped output\n',
          complete: true,
          how: 'history',
          why: null,
        };
      }
      if (method === 'terminal.rm') {
        order.push(`rpc:rm:${String(params?.['terminal'])}`);
        return { removed: params?.['terminal'] };
      }
      return undefined;
    });
    let alive = true;
    const base = noHcProcess();
    const runner = createHerdrCoreRunner({
      process: {
        ...base,
        isGroupAlive: () => alive,
        signalGroup: (_pid, signal) => {
          order.push(`signal:${signal}`);
          alive = false;
        },
      },
      repoRoot: dir,
      rpc: rpc.client,
    });
    const logPath = join(dir, 'build', 'step.log');

    const handle = await runner.start({
      command: 'sleep',
      args: ['10'],
      cwd: dir,
      env: {},
      logPath,
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });
    const stopped = await runner.abort(handle);
    await runner.closeFinished?.();
    await runner.closeFinished?.();

    expect(stopped).toBe(true);
    expect(order).toEqual([
      'rpc:kill:t7',
      'signal:SIGTERM',
      'rpc:read:t7',
      'rpc:rm:t7',
    ]);
    expect(readFileSync(logPath, 'utf8')).toBe('stopped output\n');
  });

  it('ignores terminal.rm errors during closeFinished', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-rm-'));
    let rmCalls = 0;
    const rpc = createFakeRpc((method) => {
      if (method === 'terminal.rm') {
        rmCalls += 1;
        throw new Error('hc unreachable');
      }
      return undefined;
    });
    const runner = createHerdrCoreRunner({
      process: noHcProcess(),
      repoRoot: dir,
      rpc: rpc.client,
    });

    const handle = await runner.start({
      command: 'echo',
      args: ['ok'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'deliver', 'step.log'),
      pane: { workspace: 'ws', tab: 'deliver', logsCommand: 'logs' },
    });
    await runner.abort(handle);

    await expect(runner.closeFinished?.()).resolves.toBeUndefined();
    await expect(runner.closeFinished?.()).resolves.toBeUndefined();
    expect(rmCalls).toBe(1);
  });

  it('routes headless and core pane runs in createRoutingRunner', async () => {
    const started: string[] = [];
    const make = (label: string): RunnerPort => ({
      start: async () => {
        started.push(label);
        return { id: `${label}-1` };
      },
      abort: async () => true,
      wait: async () => ({ exitCode: 0 }),
    });
    const routed = createRoutingRunner(make('headless'), make('core'));
    const base = {
      command: 'echo',
      args: [],
      cwd: '/tmp',
      env: {},
      logPath: '/tmp/step.log',
    };

    await routed.start(base);
    await routed.start({
      ...base,
      pane: { workspace: 'ws', tab: 'b', logsCommand: 'logs' },
    });

    expect(started).toEqual(['headless', 'core']);
  });

  it('sends feedback with ifStatus without force and returns false on mismatch or error', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-send-'));
    const state: { sendError?: Error } = {};
    const rpc = createFakeRpc((method) => {
      if (method === 'terminal.send') {
        if (state.sendError !== undefined) throw state.sendError;
        return { turn: 1, started: false, status: 'idle', wait: null };
      }
      return undefined;
    });
    const runner = createHerdrCoreRunner({
      process: noHcProcess(),
      repoRoot: dir,
      rpc: rpc.client,
    });

    const handle = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });

    expect(
      await runner.send?.(handle, 'report now', { ifStatus: 'idle' }),
    ).toBe(true);
    const sendCall = rpc.calls.find((call) => call.method === 'terminal.send');
    expect(sendCall).toEqual({
      method: 'terminal.send',
      params: { terminal: 't7', text: 'report now', if: 'idle' },
    });
    expect(sendCall?.params).not.toHaveProperty('force');

    state.sendError = new Error('t7 is working, not idle');
    expect(
      await runner.send?.(handle, 'report now', { ifStatus: 'idle' }),
    ).toBe(false);
    expect(await runner.send?.({ id: 'hc-missing' }, 'retry')).toBe(false);

    await runner.abort(handle);
    expect(await runner.send?.(handle, 'after abort')).toBe(false);
  });

  it('interrupts live terminal via terminal.interrupt and returns false when exited', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-interrupt-'));
    let outcome = 'stopped';
    const rpc = createFakeRpc((method) => {
      if (method === 'terminal.interrupt') {
        return { outcome, key: 'ctrl+c' };
      }
      return undefined;
    });
    const runner = createHerdrCoreRunner({
      process: noHcProcess(),
      repoRoot: dir,
      rpc: rpc.client,
    });

    const handle = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });

    expect(await runner.interrupt?.(handle)).toBe(true);
    expect(rpc.calls).toContainEqual({
      method: 'terminal.interrupt',
      params: { terminal: 't7' },
    });

    outcome = 'exited';
    expect(await runner.interrupt?.(handle)).toBe(false);
    expect(await runner.interrupt?.({ id: 'hc-missing' })).toBe(false);

    await runner.abort(handle);
  });

  it('resolves wait from finished and removed events without polling terminal.get', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-ev-finish-'));
    const rpc = createFakeRpc();
    const emitted: HerdrCoreFactEvent[] = [];
    const runner = createHerdrCoreRunner({
      process: noHcProcess(),
      repoRoot: dir,
      rpc: rpc.client,
      createId: () => 'ev-1',
      now: () => Date.UTC(2026, 11, 21, 17, 0, 0),
      onEvent: (event) => emitted.push(event),
    });

    const handle = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });
    const waitPromise = runner.wait(handle);
    rpc.emitEvent('finished', 't7', 12, {
      exit_code: 3,
      reason: 'exited',
      signal: null,
    });
    const outcome = await waitPromise;
    await runner.abort(handle);

    expect(outcome).toEqual({ exitCode: 3 });
    expect(rpc.calls.some((call) => call.method === 'terminal.get')).toBe(
      false,
    );
    expect(emitted).toEqual([
      {
        id: 'ev-1',
        occurredAt: '2026-12-21T17:00:00.000Z',
        type: '[FACT]_HERDR_FINISHED',
        payload: {
          kind: 'finished',
          address: 't7',
          seq: 12,
          exitCode: 3,
          reason: 'exited',
          signal: null,
        },
      },
    ]);

    const endHandle = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step-removed.log'),
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });
    const endWait = runner.wait(endHandle);
    rpc.emitEvent('removed', 't7', 13, {});
    expect(await endWait).toEqual({ exitCode: -1 });
    await runner.abort(endHandle);
    expect(rpc.calls.some((call) => call.method === 'terminal.get')).toBe(
      false,
    );
  });

  it('keeps wait alive across lost and restarted events and resolves on later finish', async () => {
    vi.useFakeTimers();
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-recover-'));
    const rpc = createFakeRpc();
    const emitted: HerdrCoreFactEvent[] = [];
    const runner = createHerdrCoreRunner({
      process: noHcProcess(),
      repoRoot: dir,
      rpc: rpc.client,
      recoveryGraceMs: 500,
      onEvent: (event) => emitted.push(event),
    });

    const handle = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });
    let resolved = false;
    const waitPromise = runner.wait(handle).then((outcome) => {
      resolved = true;
      return outcome;
    });

    rpc.emitEvent('lost', 't7', 1, { reason: 'holder_lost' });
    await vi.advanceTimersByTimeAsync(200);
    expect(resolved).toBe(false);
    expect(await runner.send?.(handle, 'ping')).toBe(false);
    expect(await runner.interrupt?.(handle)).toBe(false);
    expect(rpc.calls.some((c) => c.method === 'terminal.send')).toBe(false);
    expect(rpc.calls.some((c) => c.method === 'terminal.interrupt')).toBe(
      false,
    );

    rpc.emitEvent('restarted', 't7', 2, { state: 'live' });
    await vi.advanceTimersByTimeAsync(600);
    expect(resolved).toBe(false);
    expect(await runner.send?.(handle, 'resume')).toBe(true);
    expect(await runner.interrupt?.(handle)).toBe(true);

    rpc.emitEvent('finished', 't7', 3, { exit_code: 0, reason: 'exited' });
    expect(await waitPromise).toEqual({ exitCode: 0 });
    expect(emitted.map((e) => e.type)).toEqual([
      '[FACT]_HERDR_LOST',
      '[FACT]_HERDR_RESTARTED',
      '[FACT]_HERDR_FINISHED',
    ]);
    await runner.abort(handle);
  });

  it('resolves wait with lost exit when recovery grace timer expires', async () => {
    vi.useFakeTimers();
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-recover-timeout-'));
    const rpc = createFakeRpc();
    const emitted: HerdrCoreFactEvent[] = [];
    const runner = createHerdrCoreRunner({
      process: noHcProcess(),
      repoRoot: dir,
      rpc: rpc.client,
      recoveryGraceMs: 250,
      onEvent: (event) => emitted.push(event),
    });

    const handle = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });
    let resolved = false;
    const waitPromise = runner.wait(handle).then((outcome) => {
      resolved = true;
      return outcome;
    });

    rpc.emitEvent('lost', 't7', 1, { reason: 'holder_lost' });
    await vi.advanceTimersByTimeAsync(200);
    expect(resolved).toBe(false);

    await vi.advanceTimersByTimeAsync(60);
    expect(await waitPromise).toEqual({ exitCode: -1 });
    expect(emitted.map((e) => e.type)).toEqual(['[FACT]_HERDR_LOST']);
    await runner.abort(handle);
  });

  it('recovers when a missed snapshot reports the lost terminal live again', async () => {
    vi.useFakeTimers();
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-recover-snapshot-'));
    let snapshotState: 'missing' | 'live' = 'missing';
    const rpc = createFakeRpc((method, params) => {
      if (method === 'terminal.list' && params?.['all'] === true) {
        return {
          terminals:
            snapshotState === 'live' ? [{ address: 't7', state: 'live' }] : [],
          hidden_finished: 0,
          machines: [],
        };
      }
      return undefined;
    });
    const emitted: HerdrCoreFactEvent[] = [];
    const runner = createHerdrCoreRunner({
      process: noHcProcess(),
      repoRoot: dir,
      rpc: rpc.client,
      recoveryGraceMs: 200,
      onEvent: (event) => emitted.push(event),
    });

    const handle = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });
    let resolved = false;
    const waitPromise = runner.wait(handle).then((outcome) => {
      resolved = true;
      return outcome;
    });

    rpc.emitNotification('missed');
    await vi.advanceTimersByTimeAsync(50);
    expect(resolved).toBe(false);
    expect(await runner.send?.(handle, 'wait')).toBe(false);

    snapshotState = 'live';
    rpc.emitNotification('missed');
    await vi.advanceTimersByTimeAsync(300);
    expect(resolved).toBe(false);
    expect(await runner.send?.(handle, 'go')).toBe(true);
    expect(emitted.map((e) => e.type)).toEqual([
      '[FACT]_HERDR_LOST',
      '[FACT]_HERDR_RESTARTED',
    ]);

    rpc.emitEvent('finished', 't7', 10, { exit_code: 0 });
    expect(await waitPromise).toEqual({ exitCode: 0 });
    await runner.abort(handle);
  });

  it('cancels recovery timer, disables keep, and kills terminal when aborted while recovering', async () => {
    vi.useFakeTimers();
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-abort-recover-'));
    const order: string[] = [];
    const rpc = createFakeRpc((method, params) => {
      if (method === 'terminal.keep') {
        order.push(`keep:${String(params?.['keep'])}`);
        return { address: params?.['terminal'], keep: params?.['keep'] };
      }
      if (method === 'terminal.kill') {
        order.push('kill');
        return { address: params?.['terminal'], state: 'finished' };
      }
      return undefined;
    });
    const runner = createHerdrCoreRunner({
      process: noHcProcess(),
      repoRoot: dir,
      rpc: rpc.client,
      recoveryGraceMs: 200,
    });

    const handle = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });
    const waitPromise = runner.wait(handle);
    rpc.emitEvent('lost', 't7', 1, { reason: 'holder_lost' });

    const stopped = await runner.abort(handle);
    await vi.advanceTimersByTimeAsync(500);
    const outcome = await waitPromise;

    expect(stopped).toBe(true);
    expect(outcome).toEqual({ exitCode: -1 });
    expect(order).toEqual(['keep:false', 'kill']);
  });

  it('emits normalized UTC fact events without leaking env, secrets, prompts, or argv', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-ev-facts-'));
    const rpc = createFakeRpc();
    const emitted: HerdrCoreFactEvent[] = [];
    let seq = 0;
    const runner = createHerdrCoreRunner({
      process: noHcProcess(),
      repoRoot: dir,
      rpc: rpc.client,
      createId: () => `ev-${++seq}`,
      now: () => Date.UTC(2026, 11, 21, 17, 1, 2),
      onEvent: (event) => emitted.push(event),
    });

    const handle = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: { SECRET_KEY: 'top-secret' },
      logPath: join(dir, 'build', 'step.log'),
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });
    rpc.emitEvent('created', 't7', 10, {
      address: 't7',
      state: 'live',
      turn: 0,
      argv: ['claude', 'secret prompt'],
      env: { TOKEN: 'leak' },
    });
    rpc.emitEvent('status', 't7', 11, {
      state: 'working',
      kind: null,
      msg: 'running tests',
      progress: 40,
    });
    rpc.emitEvent('turn', 't7', 12, { turn: 2 });
    rpc.emitEvent('lost', 't7', 13, { reason: 'holder_lost' });
    rpc.emitEvent('restarted', 't7', 14, { state: 'live' });
    rpc.emitEvent('removed', 't7', 15, {});
    rpc.emitEvent('title', 't7', 16, { title: 'ignored' });
    rpc.emitNotification('heartbeat');
    await runner.abort(handle);

    const serialized = JSON.stringify(emitted);
    expect(emitted.map((event) => event.type)).toEqual([
      '[FACT]_HERDR_CREATED',
      '[FACT]_HERDR_STATUS',
      '[FACT]_HERDR_TURN',
      '[FACT]_HERDR_LOST',
      '[FACT]_HERDR_RESTARTED',
      '[FACT]_HERDR_REMOVED',
    ]);
    expect(emitted[0]?.occurredAt).toBe('2026-12-21T17:01:02.000Z');
    expect(emitted[1]?.payload.status).toEqual({
      state: 'working',
      kind: null,
      msg: 'running tests',
      progress: 40,
    });
    expect(serialized).not.toContain('secret prompt');
    expect(serialized).not.toContain('argv');
    expect(serialized).not.toContain('leak');
    expect(serialized).not.toContain('top-secret');
  });

  it('recovers from missed events with terminal.list snapshot and ignores stale sequences', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-ev-missed-'));
    const rpc = createFakeRpc((method, params) => {
      if (method === 'terminal.list' && params?.['all'] === true) {
        return {
          terminals: [{ address: 't7', state: 'finished', exit_code: 7 }],
          hidden_finished: 0,
          machines: [],
        };
      }
      return undefined;
    });
    const emitted: HerdrCoreFactEvent[] = [];
    const runner = createHerdrCoreRunner({
      process: noHcProcess(),
      repoRoot: dir,
      rpc: rpc.client,
      onEvent: (event) => emitted.push(event),
    });

    const handle = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });
    rpc.emitSnapshot(20, []);
    rpc.emitEvent('status', 't7', 19, { state: 'working' });
    rpc.emitEvent('status', 't7', 20, { state: 'working' });
    const waitPromise = runner.wait(handle);
    rpc.emitNotification('missed');
    const outcome = await waitPromise;
    await runner.abort(handle);

    expect(outcome).toEqual({ exitCode: 7 });
    expect(rpc.calls).toContainEqual({
      method: 'terminal.list',
      params: { all: true, labels: { genba: 'true' } },
    });
    expect(emitted).toHaveLength(0);
  });

  it('resets lastSeq when a reconnect snapshot reports a lower sequence', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-ev-reset-'));
    const rpc = createFakeRpc();
    const emitted: HerdrCoreFactEvent[] = [];
    const runner = createHerdrCoreRunner({
      process: noHcProcess(),
      repoRoot: dir,
      rpc: rpc.client,
      onEvent: (event) => emitted.push(event),
    });

    const handle = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });
    rpc.emitSnapshot(20, []);
    rpc.emitEvent('status', 't7', 19, { state: 'working' });
    expect(emitted).toHaveLength(0);

    rpc.emitSnapshot(5, []);
    rpc.emitEvent('status', 't7', 6, { state: 'working' });
    await runner.abort(handle);

    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.payload.seq).toBe(6);
  });

  it('ends wait as lost after recovery grace when missed snapshot omits the active terminal', async () => {
    vi.useFakeTimers();
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-ev-missing-'));
    const rpc = createFakeRpc((method, params) => {
      if (method === 'terminal.list' && params?.['all'] === true) {
        return {
          terminals: [{ address: 't99', state: 'live' }],
          hidden_finished: 0,
          machines: [],
        };
      }
      return undefined;
    });
    const emitted: HerdrCoreFactEvent[] = [];
    const runner = createHerdrCoreRunner({
      process: noHcProcess(),
      repoRoot: dir,
      rpc: rpc.client,
      recoveryGraceMs: 100,
      onEvent: (event) => emitted.push(event),
    });

    const handle = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });
    const waitPromise = runner.wait(handle);
    rpc.emitNotification('missed');
    await vi.advanceTimersByTimeAsync(150);
    const outcome = await waitPromise;
    await runner.abort(handle);

    expect(outcome).toEqual({ exitCode: -1 });
    expect(emitted.map((e) => e.type)).toEqual(['[FACT]_HERDR_LOST']);
  });

  it('falls back to bounded terminal.get when event stream disconnects', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-ev-drop-'));
    const statuses: AgentStatusEvent[] = [];
    let getCalls = 0;
    const rpc = createFakeRpc((method) => {
      if (method === 'terminal.get') {
        getCalls += 1;
        if (getCalls === 1) {
          return {
            address: 't7',
            state: 'live',
            turn: 2,
            status: { state: 'blocked', msg: 'awaiting approval' },
          };
        }
        return { address: 't7', state: 'finished', exit_code: 5 };
      }
      return undefined;
    });
    const runner = createHerdrCoreRunner({
      process: noHcProcess(),
      repoRoot: dir,
      rpc: rpc.client,
    });

    const handle = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      onStatus: (event) => statuses.push(event),
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });
    const waitPromise = runner.wait(handle);
    rpc.dropEvents();
    const outcome = await waitPromise;
    await runner.abort(handle);

    expect(outcome).toEqual({ exitCode: 5 });
    expect(statuses).toEqual([
      { status: 'blocked', turn: 2, msg: 'awaiting approval' },
    ]);
    expect(rpc.calls).toContainEqual({
      method: 'terminal.get',
      params: { terminal: 't7' },
    });
  });

  it('spawns one logs terminal per workspace and skips duplicates when live', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-logs-'));
    let logsLive = false;
    const logsRuns: Record<string, unknown>[] = [];
    const rpc = createFakeRpc((method, params) => {
      const labels = params?.['labels'] as Record<string, string> | undefined;
      if (method === 'terminal.list' && labels?.['herdr.tab'] === 'logs') {
        return {
          terminals: logsLive ? [{ address: 'tlogs', state: 'live' }] : [],
          hidden_finished: 0,
          machines: [],
        };
      }
      if (method === 'terminal.run' && labels?.['herdr.tab'] === 'logs') {
        logsLive = true;
        logsRuns.push(params ?? {});
        return { address: 'tlogs', state: 'live' };
      }
      return undefined;
    });
    const runner = createHerdrCoreRunner({
      process: noHcProcess(),
      repoRoot: dir,
      rpc: rpc.client,
    });

    const first = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step1.log'),
      pane: {
        workspace: 'my repo / cell 1',
        tab: 'build-1',
        logsCommand: "'/tmp/it'\\''s genba' watch --full --clear --cell cell-1",
      },
    });
    const second = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step2.log'),
      pane: {
        workspace: 'my repo / cell 1',
        tab: 'build-2',
        logsCommand: "'/tmp/it'\\''s genba' watch --full --clear --cell cell-1",
      },
    });

    await runner.abort(first);
    await runner.abort(second);
    await runner.closeFinished?.();

    expect(logsRuns).toHaveLength(1);
    expect(logsRuns[0]?.['keep']).not.toBe(true);
    expect(logsRuns[0]?.['argv']).toEqual([
      "/tmp/it's genba",
      'watch',
      '--full',
      '--clear',
      '--cell',
      'cell-1',
    ]);
    expect(
      rpc.calls.some(
        (c) => c.method === 'terminal.rm' && c.params?.['terminal'] === 'tlogs',
      ),
    ).toBe(false);
    expect(
      rpc.calls.some(
        (c) =>
          c.method === 'terminal.kill' && c.params?.['terminal'] === 'tlogs',
      ),
    ).toBe(false);
  });

  it('ignores logs terminal spawn failure and continues starting the station run', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-logs-fail-'));
    const rpc = createFakeRpc((method, params) => {
      const labels = params?.['labels'] as Record<string, string> | undefined;
      if (method === 'terminal.run' && labels?.['herdr.tab'] === 'logs') {
        throw new Error('logs spawn failed');
      }
      return undefined;
    });
    const runner = createHerdrCoreRunner({
      process: noHcProcess(),
      repoRoot: dir,
      rpc: rpc.client,
    });

    const handle = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: {
        workspace: 'ws',
        tab: 'build',
        logsCommand: 'genba watch',
      },
    });
    const waitPromise = runner.wait(handle);
    rpc.emitEvent('finished', 't7', 1, { exit_code: 0 });
    expect(await waitPromise).toEqual({ exitCode: 0 });
    await runner.abort(handle);
  });

  it('tracks status and turn events, deduplicates repeats, and stops after abort', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-status-'));
    const rpc = createFakeRpc();
    const statuses: AgentStatusEvent[] = [];
    const runner = createHerdrCoreRunner({
      process: noHcProcess(),
      repoRoot: dir,
      rpc: rpc.client,
    });

    const handle = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      onStatus: (event) => statuses.push(event),
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });
    rpc.emitEvent('status', 't7', 1, { state: 'working', msg: 'editing' });
    rpc.emitEvent('status', 't7', 2, { state: 'working', msg: 'editing' });
    rpc.emitEvent('status', 't7', 3, { status: 'unknown-state' });
    rpc.emitEvent('turn', 't7', 4, { turn: 1 });
    rpc.emitEvent('status', 't7', 5, { status: 'blocked', msg: 'confirm?' });
    rpc.emitEvent('status', 't7', 6, { state: 'done' });
    await runner.abort(handle);
    rpc.emitEvent('status', 't7', 7, { state: 'error', msg: 'after abort' });

    expect(statuses).toEqual([
      { status: 'working', turn: 0, msg: 'editing' },
      { status: 'blocked', turn: 1, msg: 'confirm?' },
      { status: 'done', turn: 1 },
    ]);
  });

  it('emits foreground fact with concise command name and strips arguments', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hc-fg-'));
    const facts: HerdrCoreFactEvent[] = [];
    const rpc = createFakeRpc();
    const runner = createHerdrCoreRunner({
      process: noHcProcess(),
      repoRoot: dir,
      rpc: rpc.client,
      onEvent: (event) => facts.push(event),
    });

    const handle = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });
    rpc.emitEvent('foreground', 't7', 1, {
      command: '/usr/bin/node script.js --token=sk-secret-value',
    });
    rpc.emitEvent('foreground', 't7', 2, { name: 'vitest' });
    await runner.abort(handle);

    const fgFacts = facts.filter((f) => f.type === '[FACT]_HERDR_FOREGROUND');
    expect(fgFacts).toHaveLength(2);
    expect(fgFacts[0]!.payload.foreground).toBe('node');
    expect(fgFacts[1]!.payload.foreground).toBe('vitest');
  });

  it('renames herdr-app spaces and tabs for logs and stations and ignores failures', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-rename-'));
    const commands: string[][] = [];
    const base = noHcProcess(commands);
    const rpc = createFakeRpc();
    const runner = createHerdrCoreRunner({
      process: {
        ...base,
        run: async (command, args, cwd) => {
          commands.push([command, ...args]);
          if (command === 'herdr-app') {
            return { exitCode: 0, stdout: '', stderr: '' };
          }
          return base.run(command, args, cwd);
        },
      },
      repoRoot: dir,
      rpc: rpc.client,
    });

    const first = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step1.log'),
      pane: {
        workspace: 'my repo / cell 1',
        tab: 'build:my-order',
        logsCommand: 'genba logs',
      },
    });
    const second = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'review', 'step2.log'),
      pane: {
        workspace: 'my repo / cell 1',
        tab: 'review:my-order',
        logsCommand: 'genba logs',
      },
    });
    await runner.abort(first);
    await runner.abort(second);

    const appCalls = commands.filter((entry) => entry[0] === 'herdr-app');
    expect(appCalls).toEqual([
      [
        'herdr-app',
        'do',
        'space.rename',
        '--id',
        'my-repo-/-cell-1',
        '--name',
        'my-repo-/-cell-1',
      ],
      ['herdr-app', 'do', 'tab.rename', '--id', 'logs', '--name', 'logs'],
      [
        'herdr-app',
        'do',
        'tab.rename',
        '--id',
        'build:my-order',
        '--name',
        'build:my-order',
      ],
      ['herdr-app', 'do', 'tab.rename', '--id', 'logs', '--name', 'logs'],
      [
        'herdr-app',
        'do',
        'tab.rename',
        '--id',
        'review:my-order',
        '--name',
        'review:my-order',
      ],
    ]);
  });

  it('ignores missing or failing herdr-app rename commands', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-rename-fail-'));
    const base = noHcProcess();
    let appCall = 0;
    const rpc = createFakeRpc();
    const runner = createHerdrCoreRunner({
      process: {
        ...base,
        run: async (command, args, cwd) => {
          if (command === 'herdr-app') {
            appCall += 1;
            if (appCall % 2 === 1) {
              throw new Error('spawn herdr-app ENOENT');
            }
            return { exitCode: 1, stdout: '', stderr: 'app not running' };
          }
          return base.run(command, args, cwd);
        },
      },
      repoRoot: dir,
      rpc: rpc.client,
    });

    const handle = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'genba logs' },
    });
    await runner.abort(handle);

    expect(appCall).toBeGreaterThan(0);
  });

  it('retries transient no space and no tab errors until herdr-app adopts them', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-rename-retry-'));
    const appCalls: string[][] = [];
    const attempts = new Map<string, number>();
    const base = noHcProcess();
    const rpc = createFakeRpc();
    const runner = createHerdrCoreRunner({
      process: {
        ...base,
        run: async (command, args, cwd) => {
          if (command === 'herdr-app') {
            appCalls.push([command, ...args]);
            const target = args[3] ?? '';
            const count = (attempts.get(target) ?? 0) + 1;
            attempts.set(target, count);
            if (target === 'ws-adopt' && count === 1) {
              return {
                exitCode: 1,
                stdout: '{"error":"no space \\"ws-adopt\\""}',
                stderr: '',
              };
            }
            if (target === 'build:adopt' && count === 1) {
              return {
                exitCode: 1,
                stdout: '',
                stderr: 'No Tab "build:adopt"',
              };
            }
            return { exitCode: 0, stdout: '', stderr: '' };
          }
          return base.run(command, args, cwd);
        },
      },
      repoRoot: dir,
      rpc: rpc.client,
    });

    const first = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step1.log'),
      pane: {
        workspace: 'ws-adopt',
        tab: 'build:adopt',
        logsCommand: 'genba logs',
      },
    });
    const second = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'review', 'step2.log'),
      pane: {
        workspace: 'ws-adopt',
        tab: 'review:adopt',
        logsCommand: 'genba logs',
      },
    });

    await runner.abort(first);
    await runner.abort(second);

    expect(
      appCalls.filter((entry) => entry[2] === 'space.rename'),
    ).toHaveLength(2);
    expect(appCalls.filter((entry) => entry[4] === 'build:adopt')).toHaveLength(
      2,
    );
  });

  it('does not memoize failed space renames and retries on the next start', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-rename-memo-'));
    const spaceCalls: string[][] = [];
    let spaceAttempts = 0;
    const base = noHcProcess();
    const rpc = createFakeRpc();
    const runner = createHerdrCoreRunner({
      process: {
        ...base,
        run: async (command, args, cwd) => {
          if (command === 'herdr-app') {
            if (args[1] === 'space.rename') {
              spaceAttempts += 1;
              spaceCalls.push([command, ...args]);
              if (spaceAttempts === 1) {
                return { exitCode: 1, stdout: '', stderr: 'no window' };
              }
            }
            return { exitCode: 0, stdout: '', stderr: '' };
          }
          return base.run(command, args, cwd);
        },
      },
      repoRoot: dir,
      rpc: rpc.client,
    });

    const first = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step1.log'),
      pane: {
        workspace: 'ws-memo',
        tab: 'build:memo',
        logsCommand: 'genba logs',
      },
    });
    const second = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'review', 'step2.log'),
      pane: {
        workspace: 'ws-memo',
        tab: 'review:memo',
        logsCommand: 'genba logs',
      },
    });

    await runner.abort(first);
    await runner.abort(second);

    expect(spaceCalls).toHaveLength(2);
  });

  it('does not retry when herdr-app throws ENOENT or returns a non-adoption error', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-rename-noretry-'));
    const appCalls: string[][] = [];
    const base = noHcProcess();
    const rpc = createFakeRpc();
    let mode: 'enoent' | 'other' = 'enoent';
    const runner = createHerdrCoreRunner({
      process: {
        ...base,
        run: async (command, args, cwd) => {
          if (command === 'herdr-app') {
            appCalls.push([command, ...args]);
            if (mode === 'enoent') {
              throw new Error('ENOENT: herdr-app not found');
            }
            return { exitCode: 1, stdout: '', stderr: 'no window' };
          }
          return base.run(command, args, cwd);
        },
      },
      repoRoot: dir,
      rpc: rpc.client,
    });

    const first = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step1.log'),
      pane: {
        workspace: 'ws-enoent',
        tab: 'build:enoent',
        logsCommand: 'genba logs',
      },
    });
    mode = 'other';
    const second = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step2.log'),
      pane: {
        workspace: 'ws-other',
        tab: 'build:other',
        logsCommand: 'genba logs',
      },
    });

    await runner.abort(first);
    await runner.abort(second);

    expect(
      appCalls.filter((entry) => entry[4] === 'build:enoent'),
    ).toHaveLength(1);
    expect(appCalls.filter((entry) => entry[4] === 'build:other')).toHaveLength(
      1,
    );
  });

  it('stops retrying rename when signal aborts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-rename-abort-'));
    const controller = new AbortController();
    const spaceCalls: string[][] = [];
    const base = noHcProcess();
    const rpc = createFakeRpc();
    const runner = createHerdrCoreRunner({
      process: {
        ...base,
        run: async (command, args, cwd) => {
          if (command === 'herdr-app') {
            if (args[1] === 'space.rename') {
              spaceCalls.push([command, ...args]);
              controller.abort();
              return {
                exitCode: 1,
                stdout: '{"error":"no space \\"ws-abort\\""}',
                stderr: '',
              };
            }
            return { exitCode: 0, stdout: '', stderr: '' };
          }
          return base.run(command, args, cwd);
        },
      },
      repoRoot: dir,
      signal: controller.signal,
      rpc: rpc.client,
    });

    const handle = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step1.log'),
      pane: {
        workspace: 'ws-abort',
        tab: 'build:abort',
        logsCommand: 'genba logs',
      },
    });

    await runner.abort(handle);

    expect(spaceCalls).toHaveLength(1);
  });

  it('stops events cleanly on closeFinished when idle', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-idle-'));
    const rpc = createFakeRpc();
    const runner = createHerdrCoreRunner({
      process: noHcProcess(),
      repoRoot: dir,
      rpc: rpc.client,
    });

    expect(rpc.subscribeCount()).toBe(0);
    const handle = await runner.start({
      command: 'claude',
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });
    expect(rpc.subscribeCount()).toBe(1);
    await runner.abort(handle);
    expect(rpc.eventsStopped()).toBe(false);
    await runner.closeFinished?.();
    expect(rpc.eventsStopped()).toBe(true);
    expect(existsSync(join(dir, 'build', `hc-1-${process.pid}.json`))).toBe(
      false,
    );
  });

  it('forwards send, interrupt, closeFinished, and onStatus through routing runner', async () => {
    const sent: string[] = [];
    const interrupted: string[] = [];
    const received: string[] = [];
    const closeHeadless = vi.fn(async () => undefined);
    const closeCore = vi.fn(async () => undefined);
    const headless: RunnerPort = {
      start: async () => ({ id: 'h-1' }),
      abort: async () => true,
      wait: async () => ({ exitCode: 0 }),
      closeFinished: closeHeadless,
    };
    const core: RunnerPort = {
      start: async (spec) => {
        spec.onStatus?.({ status: 'working', turn: 0 });
        return { id: 'c-1' };
      },
      abort: async () => true,
      wait: async () => ({ exitCode: 0 }),
      send: async (handle, text, options) => {
        sent.push(`${handle.id}:${text}:${options?.ifStatus ?? ''}`);
        return true;
      },
      interrupt: async (handle) => {
        interrupted.push(handle.id);
        return true;
      },
      closeFinished: closeCore,
    };
    const routed = createRoutingRunner(headless, core);
    const base = {
      command: 'echo',
      args: [],
      cwd: '/tmp',
      env: {},
      logPath: '/tmp/step.log',
      onStatus: (event: AgentStatusEvent) => {
        received.push(`${event.status}:${event.turn}`);
      },
    };

    const hHandle = await routed.start(base);
    const cHandle = await routed.start({
      ...base,
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });

    expect(await routed.send?.(cHandle, 'nudge', { ifStatus: 'idle' })).toBe(
      true,
    );
    expect(await routed.interrupt?.(cHandle)).toBe(true);
    expect(await routed.send?.(hHandle, 'nudge')).toBe(false);
    expect(await routed.interrupt?.(hHandle)).toBe(false);
    await routed.closeFinished?.();

    expect(sent).toEqual(['c-1:nudge:idle']);
    expect(interrupted).toEqual(['c-1']);
    expect(received).toEqual(['working:0']);
    expect(closeHeadless).toHaveBeenCalledTimes(1);
    expect(closeCore).toHaveBeenCalledTimes(1);
  });
});
