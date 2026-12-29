import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { CLI_TOKEN_FILE } from '@repo/line/runtime-paths';
import { stateDirOf } from '@repo/line/state-dir';
import { EXIT } from '#domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { CliError, repoRootOf } from '../context.ts';
import { findDaemon } from '../daemon-link.ts';
import { createTunnelCache } from '../services/tunnel-cache.ts';
import {
  DEFAULT_IDLE_MS,
  createTunnelManager,
} from '../services/tunnel-manager.ts';
import type {
  DisconnectedTunnel,
  LocalDaemonInfo,
  TunnelConnectResult,
  TunnelManager,
  TunnelStatusResult,
} from '../services/tunnel-manager.ts';

export type TunnelConnectOptions = {
  ssh?: string;
  cwd?: string;
  idleMs?: string;
  json: boolean;
};

export type TunnelStatusOptions = {
  ssh?: string;
  cwd?: string;
  idleMs?: string;
  json: boolean;
};

export type TunnelDisconnectOptions = {
  ssh?: string;
  cwd?: string;
  json: boolean;
};

const parseIdleMs = (raw: string | undefined): number => {
  if (raw === undefined) return DEFAULT_IDLE_MS;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new CliError(`--idle-ms must be a positive integer, got "${raw}"`);
  }
  return parsed;
};

const findLocalDaemonFor = async (
  deps: CliDeps,
  cwd: string,
): Promise<LocalDaemonInfo | null> => {
  const scopedDeps: CliDeps = { ...deps, cwd };
  const link = await findDaemon(scopedDeps);
  if (link === null) return null;
  const tokenPath = join(stateDirOf(link.health.repoRoot), CLI_TOKEN_FILE);
  const token = existsSync(tokenPath)
    ? readFileSync(tokenPath, 'utf8').trim()
    : '';
  return {
    repoRoot: link.health.repoRoot,
    port: Number(new URL(link.url).port),
    url: link.url,
    token,
    eventSeq: link.health.eventSeq,
  };
};

const resolveTargetCwd = async (
  deps: CliDeps,
  ssh: string | undefined,
  cwd: string | undefined,
): Promise<string> => {
  if (cwd !== undefined && cwd.length > 0) return cwd;
  if (ssh !== undefined && ssh.length > 0) return deps.cwd;
  return realpathSync(await repoRootOf(deps));
};

const buildManager = (deps: CliDeps): TunnelManager =>
  createTunnelManager({
    cache: createTunnelCache(),
    process: deps.process,
    fetch: deps.fetch,
    findLocalDaemon: (cwd) => findLocalDaemonFor(deps, cwd),
  });

const formatResult = (
  result: TunnelConnectResult | TunnelStatusResult | DisconnectedTunnel,
): string => {
  switch (result.state) {
    case 'connected': {
      const pidPart =
        result.sshPid !== undefined ? `  pid=${result.sshPid}` : '';
      return `connected  ${result.url}  local=${result.localPort}  remote=${result.remotePort}  seq=${result.eventSeq}${pidPart}`;
    }
    case 'no_daemon':
      return `no_daemon  ${result.repoRoot}`;
    case 'disconnected': {
      const pidPart =
        result.sshPid !== undefined ? `  pid=${result.sshPid}` : '';
      return `disconnected  ${result.targetKey}${pidPart}`;
    }
    case 'stale': {
      const pidPart =
        result.sshPid !== undefined ? `  pid=${result.sshPid}` : '';
      return `stale  local=${result.localPort}  remote=${result.remotePort}  reason=${result.reason}${pidPart}`;
    }
  }
};

export const runTunnelConnect = async (
  deps: CliDeps,
  options: TunnelConnectOptions,
): Promise<number> => {
  const idleMs = parseIdleMs(options.idleMs);
  const cwd = await resolveTargetCwd(deps, options.ssh, options.cwd);
  const manager = buildManager(deps);
  const result = await manager.connect({
    sshTarget: options.ssh ?? null,
    cwd,
    idleMs,
  });
  deps.out(options.json ? JSON.stringify(result) : formatResult(result));
  return EXIT.ok;
};

export const runTunnelStatus = async (
  deps: CliDeps,
  options: TunnelStatusOptions,
): Promise<number> => {
  const idleMs = parseIdleMs(options.idleMs);
  const cwd = await resolveTargetCwd(deps, options.ssh, options.cwd);
  const manager = buildManager(deps);
  const result = await manager.status({
    sshTarget: options.ssh ?? null,
    cwd,
    idleMs,
  });
  deps.out(options.json ? JSON.stringify(result) : formatResult(result));
  return EXIT.ok;
};

export const runTunnelDisconnect = async (
  deps: CliDeps,
  options: TunnelDisconnectOptions,
): Promise<number> => {
  const cwd = await resolveTargetCwd(deps, options.ssh, options.cwd);
  const manager = buildManager(deps);
  const result = await manager.disconnect({
    sshTarget: options.ssh ?? null,
    cwd,
  });
  deps.out(options.json ? JSON.stringify(result) : formatResult(result));
  return EXIT.ok;
};
