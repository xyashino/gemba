import { chmodSync, closeSync, openSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { healthContract } from '@repo/contracts/factory.contract';
import { DAEMON_HOST, daemonUrlOf } from '@repo/line/runtime-paths';
import { ensurePrivateDir } from '@repo/os-kit/fs/private-dir';
import type { ProcessPort } from '@repo/os-kit/ports/process.port';
import { z } from 'zod';
import { tunnelTargetKey } from './tunnel-cache.ts';
import type { TunnelCache, TunnelRecord } from './tunnel-cache.ts';

export const DEFAULT_IDLE_MS = 60_000;
const DEFAULT_HEALTH_TIMEOUT_MS = 10_000;
const DEFAULT_HEALTH_POLL_MS = 100;
const DEFAULT_TERMINATE_GRACE_MS = 1_000;
const SSH_SERVER_ALIVE_INTERVAL = '15';
const REMOTE_DISCOVER_CMD = 'genba __endpoint --json';
const REMOTE_DISCOVER_FALLBACK_CMD =
  '"$HOME/.local/bin/genba" __endpoint --json';
const EXIT_COMMAND_NOT_FOUND = 127;
const LOG_FILE_MODE = 0o600;

const healthSchema = healthContract.out[200];

const remoteEndpointSchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('running'),
    repoRoot: z.string(),
    port: z.number().int().min(1).max(65_535),
    url: z.string(),
    token: z.string(),
    eventSeq: z.number().int().nonnegative(),
  }),
  z.object({
    state: z.literal('stopped'),
    repoRoot: z.string(),
  }),
]);

export type LocalDaemonInfo = {
  repoRoot: string;
  port: number;
  url: string;
  token: string;
  eventSeq: number;
};

export type TunnelTarget = {
  sshTarget?: string | null;
  cwd: string;
  idleMs?: number;
};

export type ConnectedTunnel = {
  state: 'connected';
  url: string;
  localPort: number;
  remotePort: number;
  token: string;
  eventSeq: number;
  sshPid?: number;
};

export type NoDaemonTunnel = {
  state: 'no_daemon';
  repoRoot: string;
};

export type DisconnectedTunnel = {
  state: 'disconnected';
  targetKey: string;
  sshPid?: number;
};

export type StaleTunnel = {
  state: 'stale';
  targetKey: string;
  localPort: number;
  remotePort: number;
  sshPid?: number;
  reason: 'unauthorized' | 'unreachable' | 'error';
};

export type TunnelConnectResult = ConnectedTunnel | NoDaemonTunnel;
export type TunnelStatusResult =
  ConnectedTunnel | NoDaemonTunnel | DisconnectedTunnel | StaleTunnel;

export type FetchFn = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export type TunnelManagerDeps = {
  cache: TunnelCache;
  process: ProcessPort;
  fetch?: FetchFn;
  allocatePort?: () => Promise<number>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  findLocalDaemon: (cwd: string) => Promise<LocalDaemonInfo | null>;
  healthTimeoutMs?: number;
  healthPollMs?: number;
  terminateGraceMs?: number;
};

export type TunnelManager = {
  connect: (
    target: TunnelTarget,
    options?: { forceRediscover?: boolean },
  ) => Promise<TunnelConnectResult>;
  recover: (target: TunnelTarget) => Promise<TunnelConnectResult>;
  status: (target: TunnelTarget) => Promise<TunnelStatusResult>;
  disconnect: (target: {
    sshTarget?: string | null;
    cwd: string;
  }) => Promise<DisconnectedTunnel>;
  sweepIdle: (idleMs?: number) => Promise<string[]>;
};

type HealthCheckResult =
  | { status: 'ok'; eventSeq: number }
  | { status: 'unauthorized' }
  | { status: 'unreachable' }
  | { status: 'error'; httpStatus: number };

type RemoteEndpoint = z.infer<typeof remoteEndpointSchema>;

const shellQuote = (value: string): string =>
  `'${value.replaceAll("'", "'\\''")}'`;

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const defaultAllocatePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, DAEMON_HOST, () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        server.close(() => reject(new Error('failed to allocate local port')));
        return;
      }
      const { port } = address;
      server.close((error) => {
        if (error !== undefined && error !== null) {
          reject(error);
          return;
        }
        resolve(port);
      });
    });
  });

const checkHealth = async (
  fetchFn: FetchFn,
  localPort: number,
  token: string,
): Promise<HealthCheckResult> => {
  try {
    const response = await fetchFn(`${daemonUrlOf(localPort)}/api/v1/health`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    if (response.status === 401) {
      return { status: 'unauthorized' };
    }
    if (!response.ok) {
      return { status: 'error', httpStatus: response.status };
    }
    const parsed = healthSchema.safeParse(await response.json());
    if (!parsed.success) {
      return { status: 'error', httpStatus: response.status };
    }
    return { status: 'ok', eventSeq: parsed.data.eventSeq };
  } catch {
    return { status: 'unreachable' };
  }
};

const discoverRemoteEndpoint = async (
  processPort: ProcessPort,
  sshTarget: string,
  cwd: string,
): Promise<RemoteEndpoint> => {
  const quotedCwd = shellQuote(cwd);
  const localCwd = homedir();
  let result = await processPort.run(
    'ssh',
    [sshTarget, `cd ${quotedCwd} && ${REMOTE_DISCOVER_CMD}`],
    localCwd,
  );
  if (result.exitCode === EXIT_COMMAND_NOT_FOUND) {
    result = await processPort.run(
      'ssh',
      [sshTarget, `cd ${quotedCwd} && ${REMOTE_DISCOVER_FALLBACK_CMD}`],
      localCwd,
    );
  }
  if (result.exitCode !== 0) {
    const detail = result.stderr.trim() || result.stdout.trim();
    throw new Error(
      `remote endpoint discovery failed (exit ${result.exitCode})${detail ? `: ${detail}` : ''}`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(result.stdout.trim());
  } catch {
    throw new Error(
      `remote endpoint discovery returned invalid JSON: ${result.stdout.trim()}`,
    );
  }
  return remoteEndpointSchema.parse(parsed);
};

const toConnected = (
  record: TunnelRecord,
  eventSeq: number,
): ConnectedTunnel => ({
  state: 'connected',
  url: daemonUrlOf(record.localPort),
  localPort: record.localPort,
  remotePort: record.remotePort,
  token: record.token,
  eventSeq,
  ...(record.sshPid !== null ? { sshPid: record.sshPid } : {}),
});

export const createTunnelManager = (deps: TunnelManagerDeps): TunnelManager => {
  const fetchFn = deps.fetch ?? globalThis.fetch;
  const allocatePort = deps.allocatePort ?? defaultAllocatePort;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? defaultSleep;
  const healthTimeoutMs = deps.healthTimeoutMs ?? DEFAULT_HEALTH_TIMEOUT_MS;
  const healthPollMs = deps.healthPollMs ?? DEFAULT_HEALTH_POLL_MS;
  const terminateGraceMs = deps.terminateGraceMs ?? DEFAULT_TERMINATE_GRACE_MS;

  const stopPid = async (pid: number): Promise<void> => {
    if (!deps.process.isAlive(pid)) return;
    deps.process.terminate(pid);
    const deadline = now() + terminateGraceMs;
    while (deps.process.isAlive(pid) && now() < deadline) {
      await sleep(Math.min(healthPollMs, Math.max(1, deadline - now())));
    }
    if (deps.process.isAlive(pid)) {
      deps.process.forceKill(pid);
    }
  };

  const killAndRemove = async (record: TunnelRecord): Promise<void> => {
    if (record.sshPid !== null) {
      await stopPid(record.sshPid);
    }
    deps.cache.delete(record.targetKey);
  };

  const waitForHealth = async (
    localPort: number,
    token: string,
    sshPid: number,
  ): Promise<number> => {
    const deadline = now() + healthTimeoutMs;
    let lastStatus: HealthCheckResult['status'] = 'unreachable';
    while (now() <= deadline) {
      if (!deps.process.isAlive(sshPid)) {
        throw new Error(`ssh tunnel exited early (pid ${sshPid})`);
      }
      const health = await checkHealth(fetchFn, localPort, token);
      if (health.status === 'ok') {
        return health.eventSeq;
      }
      if (health.status === 'unauthorized') {
        throw new Error('tunnel health check returned 401 unauthorized');
      }
      lastStatus = health.status;
      if (now() >= deadline) break;
      await sleep(healthPollMs);
    }
    throw new Error(
      `tunnel health check timed out after ${healthTimeoutMs}ms (${lastStatus})`,
    );
  };

  const openRemoteTunnel = async (
    targetKey: string,
    sshTarget: string,
    cwd: string,
  ): Promise<TunnelConnectResult> => {
    const discovered = await discoverRemoteEndpoint(
      deps.process,
      sshTarget,
      cwd,
    );
    if (discovered.state === 'stopped') {
      return { state: 'no_daemon', repoRoot: discovered.repoRoot };
    }
    const localPort = await allocatePort();
    ensurePrivateDir(deps.cache.dir);
    const logPath = join(deps.cache.dir, `${targetKey}.ssh.log`);
    closeSync(openSync(logPath, 'a', LOG_FILE_MODE));
    chmodSync(logPath, LOG_FILE_MODE);
    const sshPid = await deps.process.spawnDetached({
      command: 'ssh',
      args: [
        '-N',
        '-o',
        'ExitOnForwardFailure=yes',
        '-o',
        `ServerAliveInterval=${SSH_SERVER_ALIVE_INTERVAL}`,
        '-L',
        `${DAEMON_HOST}:${localPort}:${DAEMON_HOST}:${discovered.port}`,
        sshTarget,
      ],
      env: {},
      cwd: homedir(),
      logPath,
    });
    try {
      const eventSeq = await waitForHealth(localPort, discovered.token, sshPid);
      const record: TunnelRecord = {
        targetKey,
        sshTarget,
        cwd,
        remotePort: discovered.port,
        localPort,
        token: discovered.token,
        sshPid,
        lastEventSeq: eventSeq,
        updatedAt: now(),
      };
      deps.cache.set(record);
      return toConnected(record, eventSeq);
    } catch (error) {
      await stopPid(sshPid);
      throw error;
    }
  };

  const connectLocal = async (cwd: string): Promise<TunnelConnectResult> => {
    const local = await deps.findLocalDaemon(cwd);
    if (local === null) {
      return { state: 'no_daemon', repoRoot: cwd };
    }
    return {
      state: 'connected',
      url: local.url,
      localPort: local.port,
      remotePort: local.port,
      token: local.token,
      eventSeq: local.eventSeq,
    };
  };

  const connect = async (
    target: TunnelTarget,
    options: { forceRediscover?: boolean } = {},
  ): Promise<TunnelConnectResult> => {
    const sshTarget = target.sshTarget ?? null;
    if (sshTarget === null) {
      return connectLocal(target.cwd);
    }
    const idleMs = target.idleMs ?? DEFAULT_IDLE_MS;
    const targetKey = tunnelTargetKey(sshTarget, target.cwd);
    const cached = deps.cache.get(targetKey);
    if (cached !== null) {
      if (options.forceRediscover) {
        await killAndRemove(cached);
      } else if (
        cached.sshPid !== null &&
        !deps.process.isAlive(cached.sshPid)
      ) {
        deps.cache.delete(targetKey);
      } else if (now() - cached.updatedAt >= idleMs) {
        await killAndRemove(cached);
      } else {
        const health = await checkHealth(
          fetchFn,
          cached.localPort,
          cached.token,
        );
        if (health.status === 'ok') {
          const refreshed: TunnelRecord = {
            ...cached,
            lastEventSeq: health.eventSeq,
            updatedAt: now(),
          };
          deps.cache.set(refreshed);
          return toConnected(refreshed, health.eventSeq);
        }
        await killAndRemove(cached);
      }
    }
    return openRemoteTunnel(targetKey, sshTarget, target.cwd);
  };

  const recover = (target: TunnelTarget): Promise<TunnelConnectResult> =>
    connect(target, { forceRediscover: true });

  const status = async (target: TunnelTarget): Promise<TunnelStatusResult> => {
    const sshTarget = target.sshTarget ?? null;
    if (sshTarget === null) {
      return connectLocal(target.cwd);
    }
    const idleMs = target.idleMs ?? DEFAULT_IDLE_MS;
    const targetKey = tunnelTargetKey(sshTarget, target.cwd);
    const cached = deps.cache.get(targetKey);
    if (cached === null) {
      return { state: 'disconnected', targetKey };
    }
    if (cached.sshPid !== null && !deps.process.isAlive(cached.sshPid)) {
      deps.cache.delete(targetKey);
      return { state: 'disconnected', targetKey };
    }
    if (now() - cached.updatedAt >= idleMs) {
      await killAndRemove(cached);
      return { state: 'disconnected', targetKey };
    }
    const health = await checkHealth(fetchFn, cached.localPort, cached.token);
    if (health.status === 'ok') {
      return toConnected(cached, health.eventSeq);
    }
    return {
      state: 'stale',
      targetKey,
      localPort: cached.localPort,
      remotePort: cached.remotePort,
      ...(cached.sshPid !== null ? { sshPid: cached.sshPid } : {}),
      reason: health.status,
    };
  };

  const disconnect = async (target: {
    sshTarget?: string | null;
    cwd: string;
  }): Promise<DisconnectedTunnel> => {
    const targetKey = tunnelTargetKey(target.sshTarget ?? null, target.cwd);
    const cached = deps.cache.get(targetKey);
    if (cached === null) {
      return { state: 'disconnected', targetKey };
    }
    await killAndRemove(cached);
    return {
      state: 'disconnected',
      targetKey,
      ...(cached.sshPid !== null ? { sshPid: cached.sshPid } : {}),
    };
  };

  const sweepIdle = async (
    idleMs: number = DEFAULT_IDLE_MS,
  ): Promise<string[]> => {
    const removed: string[] = [];
    for (const record of deps.cache.list()) {
      const dead =
        record.sshPid !== null && !deps.process.isAlive(record.sshPid);
      const expired = now() - record.updatedAt >= idleMs;
      if (dead || expired) {
        await killAndRemove(record);
        removed.push(record.targetKey);
      }
    }
    return removed;
  };

  return {
    connect,
    recover,
    status,
    disconnect,
    sweepIdle,
  };
};
