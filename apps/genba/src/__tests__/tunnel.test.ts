import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGitAdapter } from '@repo/cell/probes';
import { daemonUrlOf } from '@repo/line/runtime-paths';
import type {
  DetachedSpec,
  ProcessPort,
  ProcessResult,
} from '@repo/os-kit/ports/process.port';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { matchCommand } from '../cli/commands-registry.ts';
import type { CliDeps } from '../cli/context.ts';
import {
  createTunnelCache,
  tunnelTargetKey,
  tunnelsDirOf,
} from '../cli/services/tunnel-cache.ts';
import { createTunnelManager } from '../cli/services/tunnel-manager.ts';
import type { LocalDaemonInfo } from '../cli/services/tunnel-manager.ts';
import { EXIT } from '../domain/exit-codes.ts';

const tempDirs: string[] = [];

const makeTempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'genba-tunnel-test-'));
  tempDirs.push(dir);
  return dir;
};

type FakeProcessOptions = {
  onRun?: (
    command: string,
    args: readonly string[],
    cwd: string,
  ) => Promise<ProcessResult>;
  onSpawn?: (spec: DetachedSpec) => Promise<number>;
  surviveTerminate?: Set<number>;
};

const makeFakeProcess = (options: FakeProcessOptions = {}) => {
  const alive = new Set<number>();
  const runCalls: { command: string; args: readonly string[]; cwd: string }[] =
    [];
  const spawnCalls: DetachedSpec[] = [];
  const terminated: number[] = [];
  const forceKilled: number[] = [];
  let nextPid = 4000;

  const port: ProcessPort = {
    run: async (command, args, cwd) => {
      runCalls.push({ command, args, cwd });
      if (options.onRun !== undefined) {
        return options.onRun(command, args, cwd);
      }
      return { exitCode: 1, stdout: '', stderr: 'unexpected run' };
    },
    spawnDetached: async (spec) => {
      spawnCalls.push(spec);
      const pid =
        options.onSpawn !== undefined ? await options.onSpawn(spec) : nextPid++;
      alive.add(pid);
      return pid;
    },
    isAlive: (pid) => alive.has(pid),
    parentPid: () => process.pid,
    terminate: (pid) => {
      terminated.push(pid);
      if (!options.surviveTerminate?.has(pid)) {
        alive.delete(pid);
      }
    },
    forceKill: (pid) => {
      forceKilled.push(pid);
      alive.delete(pid);
    },
    signalGroup: () => {},
    isGroupAlive: () => false,
    commandOf: async () => null,
    probeUrl: async () => false,
  };

  return {
    port,
    alive,
    runCalls,
    spawnCalls,
    terminated,
    forceKilled,
  };
};

const healthResponse = (
  repoRoot: string,
  eventSeq: number,
  pid = 999,
): Response =>
  Response.json({
    code: 200,
    pid,
    repoRoot,
    eventSeq,
    desired: 1,
    crashLoop: false,
    cells: [],
  });

const makeCliDeps = (
  cwd: string,
  out: string[],
  err: string[],
  overrides: Partial<CliDeps> = {},
): CliDeps => {
  const proc = makeFakeProcess();
  return {
    cwd,
    port: null,
    selfCommand: [],
    version: null,
    buildCommit: null,
    sourceDir: null,
    binaryPath: 'genba',
    git: createGitAdapter(proc.port),
    process: proc.port,
    catalog: {} as CliDeps['catalog'],
    forgeOf: () => {
      throw new Error('unused');
    },
    out: (text) => out.push(text),
    err: (text) => err.push(text),
    ...overrides,
  };
};

afterEach(() => {
  vi.unstubAllEnvs();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe('tunnel cache', () => {
  it('derives deterministic target keys and respects XDG_STATE_HOME', () => {
    const keyA = tunnelTargetKey('vps', '/srv/repo');
    const keyB = tunnelTargetKey('vps', '/srv/repo');
    const keyLocal = tunnelTargetKey(null, '/srv/repo');
    const keyUndefined = tunnelTargetKey(undefined, '/srv/repo');

    expect(keyA).toBe(keyB);
    expect(keyA).not.toBe(keyLocal);
    expect(keyLocal).toBe(keyUndefined);
    expect(tunnelsDirOf({ XDG_STATE_HOME: '/custom/state' }, '/home/u')).toBe(
      '/custom/state/genba/tunnels',
    );
    expect(tunnelsDirOf({}, '/home/u')).toBe(
      '/home/u/.local/state/genba/tunnels',
    );
  });

  it('persists records with 0700 directory and 0600 file permissions and prunes dead pids', () => {
    const dir = join(makeTempDir(), 'tunnels');
    const cache = createTunnelCache({ dir });
    const aliveKey = tunnelTargetKey('vps-1', '/repo/a');
    const deadKey = tunnelTargetKey('vps-2', '/repo/b');

    cache.set({
      targetKey: aliveKey,
      sshTarget: 'vps-1',
      cwd: '/repo/a',
      remotePort: 3100,
      localPort: 4100,
      token: 'secret-alive',
      sshPid: 111,
      lastEventSeq: 4,
      updatedAt: 1000,
    });
    cache.set({
      targetKey: deadKey,
      sshTarget: 'vps-2',
      cwd: '/repo/b',
      remotePort: 3200,
      localPort: 4200,
      token: 'secret-dead',
      sshPid: 222,
      lastEventSeq: 8,
      updatedAt: 2000,
    });

    const dirMode = statSync(dir).mode & 0o777;
    const fileMode = statSync(join(dir, `${aliveKey}.json`)).mode & 0o777;
    expect(dirMode).toBe(0o700);
    expect(fileMode).toBe(0o600);

    const pruned = cache.pruneDead((pid) => pid === 111);
    expect(pruned.map((r) => r.targetKey)).toEqual([deadKey]);
    expect(cache.get(aliveKey)?.token).toBe('secret-alive');
    expect(cache.get(deadKey)).toBeNull();
    expect(existsSync(join(dir, `${deadKey}.json`))).toBe(false);
  });
});

describe('tunnel manager', () => {
  it('connects to local daemon without spawning ssh', async () => {
    const cache = createTunnelCache({ dir: join(makeTempDir(), 'tunnels') });
    const proc = makeFakeProcess();
    const localDaemon: LocalDaemonInfo = {
      repoRoot: '/local/repo',
      port: 3333,
      url: daemonUrlOf(3333),
      token: 'local-tok',
      eventSeq: 9,
    };
    const manager = createTunnelManager({
      cache,
      process: proc.port,
      findLocalDaemon: async () => localDaemon,
    });

    const result = await manager.connect({ cwd: '/local/repo' });

    expect(result).toEqual({
      state: 'connected',
      url: daemonUrlOf(3333),
      localPort: 3333,
      remotePort: 3333,
      token: 'local-tok',
      eventSeq: 9,
    });
    expect(proc.runCalls).toHaveLength(0);
    expect(proc.spawnCalls).toHaveLength(0);
  });

  it('returns no_daemon when remote endpoint reports stopped and spawns no tunnel', async () => {
    const cache = createTunnelCache({ dir: join(makeTempDir(), 'tunnels') });
    const proc = makeFakeProcess({
      onRun: async () => ({
        exitCode: 0,
        stdout: JSON.stringify({ state: 'stopped', repoRoot: '/remote/repo' }),
        stderr: '',
      }),
    });
    const manager = createTunnelManager({
      cache,
      process: proc.port,
      findLocalDaemon: async () => null,
    });

    const result = await manager.connect({
      sshTarget: 'dev@vps',
      cwd: "/remote/repo's dir",
    });

    expect(result).toEqual({ state: 'no_daemon', repoRoot: '/remote/repo' });
    expect(proc.spawnCalls).toHaveLength(0);
    expect(proc.runCalls).toHaveLength(1);
    expect(proc.runCalls[0]?.args[1]).toContain(
      "cd '/remote/repo'\\''s dir' && genba __endpoint --json",
    );
  });

  it('falls back to $HOME/.local/bin/genba when remote discovery exits 127', async () => {
    const cache = createTunnelCache({ dir: join(makeTempDir(), 'tunnels') });
    let calls = 0;
    const proc = makeFakeProcess({
      onRun: async () => {
        calls += 1;
        if (calls === 1) {
          return { exitCode: 127, stdout: '', stderr: 'genba: not found' };
        }
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            state: 'running',
            repoRoot: '/remote/repo',
            port: 3456,
            url: daemonUrlOf(3456),
            token: 'remote-tok',
            eventSeq: 15,
          }),
          stderr: '',
        };
      },
    });
    const manager = createTunnelManager({
      cache,
      process: proc.port,
      allocatePort: async () => 51234,
      fetch: async (input, init) => {
        expect(String(input)).toBe(`${daemonUrlOf(51234)}/api/v1/health`);
        expect(new Headers(init?.headers).get('authorization')).toBe(
          'Bearer remote-tok',
        );
        return healthResponse('/remote/repo', 15);
      },
      findLocalDaemon: async () => null,
      sleep: async () => {},
    });

    const result = await manager.connect({
      sshTarget: 'dev@vps',
      cwd: '/remote/repo',
    });

    expect(calls).toBe(2);
    expect(proc.runCalls[1]?.args[1]).toContain(
      '"$HOME/.local/bin/genba" __endpoint --json',
    );
    expect(result).toEqual({
      state: 'connected',
      url: daemonUrlOf(51234),
      localPort: 51234,
      remotePort: 3456,
      token: 'remote-tok',
      eventSeq: 15,
      sshPid: 4000,
    });
  });

  it('reuses a healthy cached tunnel and updates heartbeat without respawning ssh', async () => {
    const dir = join(makeTempDir(), 'tunnels');
    const cache = createTunnelCache({ dir });
    let clock = 1000;
    let healthSeq = 20;
    const proc = makeFakeProcess({
      onRun: async () => ({
        exitCode: 0,
        stdout: JSON.stringify({
          state: 'running',
          repoRoot: '/remote/repo',
          port: 3500,
          url: daemonUrlOf(3500),
          token: 'tok-1',
          eventSeq: 20,
        }),
        stderr: '',
      }),
    });
    const manager = createTunnelManager({
      cache,
      process: proc.port,
      allocatePort: async () => 52000,
      now: () => clock,
      sleep: async () => {},
      fetch: async () => healthResponse('/remote/repo', healthSeq),
      findLocalDaemon: async () => null,
    });

    const first = await manager.connect({
      sshTarget: 'dev@vps',
      cwd: '/remote/repo',
      idleMs: 60_000,
    });
    clock = 40_000;
    healthSeq = 25;
    const second = await manager.connect({
      sshTarget: 'dev@vps',
      cwd: '/remote/repo',
      idleMs: 60_000,
    });

    expect(first.state).toBe('connected');
    expect(second).toEqual({
      state: 'connected',
      url: daemonUrlOf(52000),
      localPort: 52000,
      remotePort: 3500,
      token: 'tok-1',
      eventSeq: 25,
      sshPid: 4000,
    });
    expect(proc.spawnCalls).toHaveLength(1);
    expect(proc.runCalls).toHaveLength(1);
    const key = tunnelTargetKey('dev@vps', '/remote/repo');
    const persisted = JSON.parse(
      readFileSync(join(dir, `${key}.json`), 'utf8'),
    );
    expect(persisted.updatedAt).toBe(40_000);
    expect(persisted.lastEventSeq).toBe(25);
  });

  it('recovers from 401 by invalidating cache, killing stale sshPid, rediscovering, and reconnecting', async () => {
    const cache = createTunnelCache({ dir: join(makeTempDir(), 'tunnels') });
    let discoverCount = 0;
    let allocated = 53000;
    let activeToken = 'old-tok';
    const proc = makeFakeProcess({
      onRun: async () => {
        discoverCount += 1;
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            state: 'running',
            repoRoot: '/remote/repo',
            port: discoverCount === 1 ? 3600 : 3601,
            url: daemonUrlOf(discoverCount === 1 ? 3600 : 3601),
            token: discoverCount === 1 ? 'old-tok' : 'new-tok',
            eventSeq: discoverCount === 1 ? 10 : 42,
          }),
          stderr: '',
        };
      },
    });
    const manager = createTunnelManager({
      cache,
      process: proc.port,
      allocatePort: async () => allocated++,
      sleep: async () => {},
      fetch: async (_input, init) => {
        const auth = new Headers(init?.headers).get('authorization');
        if (auth !== `Bearer ${activeToken}`) {
          return new Response('unauthorized', { status: 401 });
        }
        return healthResponse('/remote/repo', discoverCount === 1 ? 10 : 42);
      },
      findLocalDaemon: async () => null,
    });

    const first = await manager.connect({
      sshTarget: 'dev@vps',
      cwd: '/remote/repo',
    });
    expect(first.state).toBe('connected');

    activeToken = 'new-tok';
    const recovered = await manager.connect({
      sshTarget: 'dev@vps',
      cwd: '/remote/repo',
    });

    expect(discoverCount).toBe(2);
    expect(proc.terminated).toEqual([4000]);
    expect(recovered).toEqual({
      state: 'connected',
      url: daemonUrlOf(53001),
      localPort: 53001,
      remotePort: 3601,
      token: 'new-tok',
      eventSeq: 42,
      sshPid: 4001,
    });
  });

  it('recovers from ECONNREFUSED by killing stale sshPid and reopening on new remote port', async () => {
    const cache = createTunnelCache({ dir: join(makeTempDir(), 'tunnels') });
    let discoverCount = 0;
    let allocated = 54000;
    let refuseOld = false;
    const proc = makeFakeProcess({
      onRun: async () => {
        discoverCount += 1;
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            state: 'running',
            repoRoot: '/remote/repo',
            port: discoverCount === 1 ? 3700 : 3799,
            url: daemonUrlOf(discoverCount === 1 ? 3700 : 3799),
            token: discoverCount === 1 ? 'tok-a' : 'tok-b',
            eventSeq: discoverCount === 1 ? 3 : 19,
          }),
          stderr: '',
        };
      },
    });
    const manager = createTunnelManager({
      cache,
      process: proc.port,
      allocatePort: async () => allocated++,
      sleep: async () => {},
      fetch: async (input) => {
        if (refuseOld && String(input).includes('54000')) {
          throw new Error('connect ECONNREFUSED 127.0.0.1:54000');
        }
        return healthResponse('/remote/repo', discoverCount === 1 ? 3 : 19);
      },
      findLocalDaemon: async () => null,
    });

    await manager.connect({ sshTarget: 'dev@vps', cwd: '/remote/repo' });
    refuseOld = true;
    const recovered = await manager.connect({
      sshTarget: 'dev@vps',
      cwd: '/remote/repo',
    });

    expect(discoverCount).toBe(2);
    expect(proc.terminated).toEqual([4000]);
    expect(recovered).toEqual({
      state: 'connected',
      url: daemonUrlOf(54001),
      localPort: 54001,
      remotePort: 3799,
      token: 'tok-b',
      eventSeq: 19,
      sshPid: 4001,
    });
  });

  it('disconnects with SIGTERM and SIGKILL fallback and deletes cache file', async () => {
    const dir = join(makeTempDir(), 'tunnels');
    const cache = createTunnelCache({ dir });
    const survive = new Set([4000]);
    let clock = 0;
    const proc = makeFakeProcess({
      surviveTerminate: survive,
      onRun: async () => ({
        exitCode: 0,
        stdout: JSON.stringify({
          state: 'running',
          repoRoot: '/remote/repo',
          port: 3800,
          url: daemonUrlOf(3800),
          token: 'tok-kill',
          eventSeq: 1,
        }),
        stderr: '',
      }),
    });
    const manager = createTunnelManager({
      cache,
      process: proc.port,
      allocatePort: async () => 55000,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      terminateGraceMs: 200,
      fetch: async () => healthResponse('/remote/repo', 1),
      findLocalDaemon: async () => null,
    });

    await manager.connect({ sshTarget: 'dev@vps', cwd: '/remote/repo' });
    const key = tunnelTargetKey('dev@vps', '/remote/repo');
    expect(existsSync(join(dir, `${key}.json`))).toBe(true);

    const disconnected = await manager.disconnect({
      sshTarget: 'dev@vps',
      cwd: '/remote/repo',
    });

    expect(disconnected).toEqual({
      state: 'disconnected',
      targetKey: key,
      sshPid: 4000,
    });
    expect(proc.terminated).toEqual([4000]);
    expect(proc.forceKilled).toEqual([4000]);
    expect(existsSync(join(dir, `${key}.json`))).toBe(false);
  });

  it('sweeps expired idle tunnels and keeps renewed ones alive', async () => {
    const cache = createTunnelCache({ dir: join(makeTempDir(), 'tunnels') });
    let clock = 0;
    let allocated = 56000;
    const proc = makeFakeProcess({
      onRun: async (_cmd, args) => ({
        exitCode: 0,
        stdout: JSON.stringify({
          state: 'running',
          repoRoot: args[1]?.includes('/repo/a') ? '/repo/a' : '/repo/b',
          port: 3900,
          url: daemonUrlOf(3900),
          token: 'tok',
          eventSeq: 1,
        }),
        stderr: '',
      }),
    });
    const manager = createTunnelManager({
      cache,
      process: proc.port,
      allocatePort: async () => allocated++,
      now: () => clock,
      sleep: async () => {},
      fetch: async () => healthResponse('/repo/a', 1),
      findLocalDaemon: async () => null,
    });

    await manager.connect({ sshTarget: 'vps', cwd: '/repo/a', idleMs: 60_000 });
    clock = 30_000;
    await manager.connect({ sshTarget: 'vps', cwd: '/repo/b', idleMs: 60_000 });
    clock = 65_000;
    const swept = await manager.sweepIdle(60_000);

    expect(swept).toEqual([tunnelTargetKey('vps', '/repo/a')]);
    expect(proc.terminated).toEqual([4000]);
    expect(cache.get(tunnelTargetKey('vps', '/repo/a'))).toBeNull();
    expect(cache.get(tunnelTargetKey('vps', '/repo/b'))).not.toBeNull();
  });

  it('kills spawned ssh process when health check fails with 401', async () => {
    const dir = join(makeTempDir(), 'tunnels');
    const cache = createTunnelCache({ dir });
    const remoteCwd = '/nonexistent/remote-repo';
    const proc = makeFakeProcess({
      onRun: async () => ({
        exitCode: 0,
        stdout: JSON.stringify({
          state: 'running',
          repoRoot: remoteCwd,
          port: 3999,
          url: daemonUrlOf(3999),
          token: 'bad-tok',
          eventSeq: 1,
        }),
        stderr: '',
      }),
    });
    const manager = createTunnelManager({
      cache,
      process: proc.port,
      allocatePort: async () => 57000,
      sleep: async () => {},
      fetch: async () => new Response('unauthorized', { status: 401 }),
      findLocalDaemon: async () => null,
    });

    await expect(
      manager.connect({ sshTarget: 'dev@vps', cwd: remoteCwd }),
    ).rejects.toThrow('401');
    expect(proc.terminated).toEqual([4000]);
    expect(cache.list()).toHaveLength(0);
    const key = tunnelTargetKey('dev@vps', remoteCwd);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(statSync(join(dir, `${key}.ssh.log`)).mode & 0o777).toBe(0o600);
    expect(proc.runCalls[0]?.cwd).not.toBe(remoteCwd);
    expect(proc.spawnCalls[0]?.cwd).not.toBe(remoteCwd);
  });

  it('uses a local cwd for ssh spawns instead of the remote target path', async () => {
    const dir = join(makeTempDir(), 'tunnels');
    const cache = createTunnelCache({ dir });
    const remoteCwd = '/srv/only-on-remote-vps/repo';
    let calls = 0;
    const proc = makeFakeProcess({
      onRun: async () => {
        calls += 1;
        if (calls === 1) {
          return { exitCode: 127, stdout: '', stderr: 'genba: not found' };
        }
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            state: 'running',
            repoRoot: remoteCwd,
            port: 3950,
            url: daemonUrlOf(3950),
            token: 'tok-local-cwd',
            eventSeq: 5,
          }),
          stderr: '',
        };
      },
    });
    const manager = createTunnelManager({
      cache,
      process: proc.port,
      allocatePort: async () => 57500,
      sleep: async () => {},
      fetch: async () => healthResponse(remoteCwd, 5),
      findLocalDaemon: async () => null,
    });

    await manager.connect({ sshTarget: 'dev@vps', cwd: remoteCwd });

    expect(proc.runCalls).toHaveLength(2);
    expect(proc.runCalls[0]?.cwd).not.toBe(remoteCwd);
    expect(proc.runCalls[1]?.cwd).not.toBe(remoteCwd);
    expect(proc.spawnCalls[0]?.cwd).not.toBe(remoteCwd);
    const key = tunnelTargetKey('dev@vps', remoteCwd);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(statSync(join(dir, `${key}.ssh.log`)).mode & 0o777).toBe(0o600);
  });

  it('forces rediscovery and replaces a healthy cached tunnel on recover', async () => {
    const cache = createTunnelCache({ dir: join(makeTempDir(), 'tunnels') });
    let discoverCount = 0;
    let allocated = 58000;
    const proc = makeFakeProcess({
      onRun: async () => {
        discoverCount += 1;
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            state: 'running',
            repoRoot: '/remote/repo',
            port: discoverCount === 1 ? 4200 : 4201,
            url: daemonUrlOf(discoverCount === 1 ? 4200 : 4201),
            token: discoverCount === 1 ? 'tok-1' : 'tok-2',
            eventSeq: discoverCount === 1 ? 10 : 12,
          }),
          stderr: '',
        };
      },
    });
    const manager = createTunnelManager({
      cache,
      process: proc.port,
      allocatePort: async () => allocated++,
      sleep: async () => {},
      fetch: async () =>
        healthResponse('/remote/repo', discoverCount === 1 ? 10 : 12),
      findLocalDaemon: async () => null,
    });

    const initial = await manager.connect({
      sshTarget: 'dev@vps',
      cwd: '/remote/repo',
    });
    const recovered = await manager.recover({
      sshTarget: 'dev@vps',
      cwd: '/remote/repo',
    });

    expect(initial.state).toBe('connected');
    expect(discoverCount).toBe(2);
    expect(proc.terminated).toEqual([4000]);
    expect(recovered).toEqual({
      state: 'connected',
      url: daemonUrlOf(58001),
      localPort: 58001,
      remotePort: 4201,
      token: 'tok-2',
      eventSeq: 12,
      sshPid: 4001,
    });
  });
});

describe('tunnel command registry', () => {
  it('dispatches tunnel connect, status, and disconnect and omits token in plain text', async () => {
    const repo = makeTempDir();
    const stateHome = makeTempDir();
    vi.stubEnv('XDG_STATE_HOME', stateHome);
    const out: string[] = [];
    const err: string[] = [];
    const matchConnect = matchCommand([
      'tunnel',
      'connect',
      '--ssh',
      'dev@vps',
      '--cwd',
      repo,
    ]);
    const matchStatus = matchCommand([
      'tunnel',
      'status',
      '--ssh',
      'dev@vps',
      '--cwd',
      repo,
      '--json',
    ]);
    const matchDisconnect = matchCommand([
      'tunnel',
      'disconnect',
      '--ssh',
      'dev@vps',
      '--cwd',
      repo,
      '--json',
    ]);

    expect(matchConnect).not.toBeNull();
    expect(matchStatus).not.toBeNull();
    expect(matchDisconnect).not.toBeNull();

    const secretToken = 'super-secret-cli-token';
    const proc = makeFakeProcess({
      onRun: async () => ({
        exitCode: 0,
        stdout: JSON.stringify({
          state: 'running',
          repoRoot: repo,
          port: 4111,
          url: daemonUrlOf(4111),
          token: secretToken,
          eventSeq: 7,
        }),
        stderr: '',
      }),
    });
    const deps = makeCliDeps(repo, out, err, {
      process: proc.port,
      fetch: Object.assign(async () => healthResponse(repo, 7), {
        preconnect: () => {},
      }),
    });

    const connectCode = await matchConnect!.entry.run(deps, matchConnect!.rest);
    const statusCode = await matchStatus!.entry.run(deps, matchStatus!.rest);
    const disconnectCode = await matchDisconnect!.entry.run(
      deps,
      matchDisconnect!.rest,
    );

    expect(connectCode).toBe(EXIT.ok);
    expect(statusCode).toBe(EXIT.ok);
    expect(disconnectCode).toBe(EXIT.ok);
    expect(err).toEqual([]);
    expect(out[0]).toContain('connected');
    expect(out[0]).not.toContain(secretToken);
    expect(JSON.parse(out[1] ?? '{}')).toMatchObject({
      state: 'connected',
      remotePort: 4111,
      token: secretToken,
      eventSeq: 7,
    });
    expect(JSON.parse(out[2] ?? '{}')).toMatchObject({
      state: 'disconnected',
    });
  });
});
