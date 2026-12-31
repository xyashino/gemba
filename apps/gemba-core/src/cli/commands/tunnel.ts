import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CLI_TOKEN_FILE } from '@repo/line/runtime-paths';
import { hostStateDirOf } from '@repo/line/state-dir';
import { EXIT } from '#domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { CliError } from '../context.ts';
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
  idleMs?: string;
  json: boolean;
};

export type TunnelStatusOptions = {
  ssh?: string;
  idleMs?: string;
  json: boolean;
};

export type TunnelDisconnectOptions = {
  ssh?: string;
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

const findLocalDaemon = async (
  deps: CliDeps,
): Promise<LocalDaemonInfo | null> => {
  const link = await findDaemon(deps);
  if (link === null) return null;
  const tokenPath = join(hostStateDirOf(), CLI_TOKEN_FILE);
  const token = existsSync(tokenPath)
    ? readFileSync(tokenPath, 'utf8').trim()
    : '';
  return {
    host: link.health.host,
    projectsCount: link.health.projectsCount,
    port: Number(new URL(link.url).port),
    url: link.url,
    token,
    eventSeq: link.health.eventSeq,
  };
};

const buildManager = (deps: CliDeps): TunnelManager =>
  createTunnelManager({
    cache: createTunnelCache(),
    process: deps.process,
    fetch: deps.fetch,
    findLocalDaemon: () => findLocalDaemon(deps),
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
      return `no_daemon  ${result.host}`;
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
  const manager = buildManager(deps);
  const result = await manager.connect({
    sshTarget: options.ssh ?? null,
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
  const manager = buildManager(deps);
  const result = await manager.status({
    sshTarget: options.ssh ?? null,
    idleMs,
  });
  deps.out(options.json ? JSON.stringify(result) : formatResult(result));
  return EXIT.ok;
};

export const runTunnelDisconnect = async (
  deps: CliDeps,
  options: TunnelDisconnectOptions,
): Promise<number> => {
  const manager = buildManager(deps);
  const result = await manager.disconnect({
    sshTarget: options.ssh ?? null,
  });
  deps.out(options.json ? JSON.stringify(result) : formatResult(result));
  return EXIT.ok;
};
