import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { healthContract } from '@repo/contracts/factory.contract';
import type { Project } from '@repo/contracts/projects.contract';
import { z } from 'zod';
import { createCliFactoryClient } from '@repo/factory-client/cli-client';
import type { CliFactoryClient } from '@repo/factory-client/cli-client';
import { ApiError, ApiUnreachableError } from '@repo/factory-client/errors';
import {
  ADDR_FILE,
  CLI_TOKEN_FILE,
  DAEMON_HOST,
  PORT_ENV,
  daemonUrlOf,
} from '@repo/line/runtime-paths';
import { hostDataDirOf, hostStateDirOf } from '@repo/line/state-dir';
import type { CliDeps } from './context.ts';
import { CliError, repoRootOf } from './context.ts';

const BOOT_TIMEOUT_MS = 15_000;
const POLL_MS = 100;
const LOG_TAIL_CHARS = 2_000;
const NAME_HASH_LENGTH = 6;
const DAEMON_PID_FILE = 'daemon.pid';
const DAEMON_MARKER = '__daemon';
const NOT_IN_PROJECT_ERROR =
  'not inside a registered project; pass --project <id> or run gc project add';

export const healthSchema = healthContract.out[200];

export type Health = z.infer<typeof healthSchema>;

export type DaemonLink = {
  api: CliFactoryClient;
  health: Health;
  url: string;
};

type DaemonTarget = {
  url: string;
  port: number;
};

export type EnsureDaemonOptions = {
  port?: number;
};

export class PortConflictError extends CliError {}

export class DaemonAuthError extends CliError {}

const portHint = (port: number): string =>
  `another process holds port ${port}: stop it, or set ${PORT_ENV}`;

const tokenMismatchHint = (port: number, pid: number): string =>
  `gc server (pid ${pid}) on port ${port} rejected cli-token: run \`gc stop\` to restart it`;

const parseAddrTarget = (raw: string): DaemonTarget | null => {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (
    parsed.protocol !== 'http:' ||
    parsed.hostname !== DAEMON_HOST ||
    parsed.pathname !== '/' ||
    parsed.search !== '' ||
    parsed.hash !== ''
  ) {
    return null;
  }
  const port = Number(parsed.port);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return null;
  return { url: daemonUrlOf(port), port };
};

const readAddrTarget = (): DaemonTarget | null => {
  const addrPath = join(hostStateDirOf(), ADDR_FILE);
  if (!existsSync(addrPath)) return null;
  return parseAddrTarget(readFileSync(addrPath, 'utf8'));
};

const targetOf = (deps: CliDeps): DaemonTarget | null => {
  if (deps.port !== null) {
    return { url: daemonUrlOf(deps.port), port: deps.port };
  }
  return readAddrTarget();
};

const targetsHostDaemon = (deps: CliDeps, port: number): boolean =>
  deps.port === null || readAddrTarget()?.port === port;

const uniqueProjectName = (
  root: string,
  existing: readonly Project[],
): string => {
  const base = basename(root) || 'project';
  if (!existing.some((project) => project.name === base)) return base;
  const suffix = createHash('sha256')
    .update(root)
    .digest('hex')
    .slice(0, NAME_HASH_LENGTH);
  return `${base}-${suffix}`;
};

export const liveDaemonPidOf = async (
  deps: CliDeps,
): Promise<number | null> => {
  if (deps.port !== null && readAddrTarget()?.port !== deps.port) return null;
  const pidPath = join(hostDataDirOf(), DAEMON_PID_FILE);
  if (!existsSync(pidPath)) return null;
  const pid = Number(readFileSync(pidPath, 'utf8').trim());
  if (!Number.isInteger(pid) || pid <= 0 || !deps.process.isAlive(pid)) {
    return null;
  }
  const command = await deps.process.commandOf(pid);
  if (command === null || !command.includes(DAEMON_MARKER)) return null;
  return pid;
};

export const findDaemon = async (deps: CliDeps): Promise<DaemonLink | null> => {
  const target = targetOf(deps);
  if (target === null) return null;
  const tokenPath = join(hostStateDirOf(), CLI_TOKEN_FILE);
  const token = existsSync(tokenPath)
    ? readFileSync(tokenPath, 'utf8').trim()
    : 'none';
  const api = createCliFactoryClient({ url: target.url, token });
  try {
    const health = await api.health();
    return { api, health, url: target.url };
  } catch (error) {
    if (error instanceof ApiUnreachableError) return null;
    if (error instanceof ApiError && error.status === 401) {
      if (targetsHostDaemon(deps, target.port)) {
        const pid = await liveDaemonPidOf(deps);
        if (pid !== null) {
          throw new DaemonAuthError(tokenMismatchHint(target.port, pid));
        }
      }
      throw new PortConflictError(portHint(target.port));
    }
    throw error;
  }
};

export const requireDaemon = async (deps: CliDeps): Promise<DaemonLink> => {
  const link = await findDaemon(deps);
  if (link === null) {
    throw new CliError('no gc server is running: run `gc server start`');
  }
  return link;
};

export const ensureDaemon = async (
  deps: CliDeps,
  options: EnsureDaemonOptions = {},
): Promise<DaemonLink> => {
  const scopedDeps: CliDeps =
    options.port !== undefined ? { ...deps, port: options.port } : deps;
  const running = await findDaemon(scopedDeps);
  if (running !== null) return running;
  const logPath = join(hostDataDirOf(), 'logs', 'daemon.log');
  const [command = '', ...prefix] = deps.selfCommand;
  const env: Record<string, string> = {};
  if (options.port !== undefined) {
    env[PORT_ENV] = String(options.port);
  } else if (deps.port !== null) {
    env[PORT_ENV] = String(deps.port);
  }
  const pid = await deps.process.spawnDetached({
    command,
    args: [...prefix, '__daemon'],
    env,
    cwd: homedir(),
    logPath,
  });
  const deadline = Date.now() + BOOT_TIMEOUT_MS;
  while (Date.now() < deadline && deps.process.isAlive(pid)) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    const link = await findDaemon(scopedDeps).catch((error) => {
      if (error instanceof PortConflictError) throw error;
      if (error instanceof CliError) return null;
      throw error;
    });
    if (link !== null) return link;
  }
  const log = existsSync(logPath) ? readFileSync(logPath, 'utf8') : '';
  throw new CliError(
    `the gc server did not start\n${log.slice(-LOG_TAIL_CHARS)}`,
  );
};

export const resolveProjectOf = async (
  deps: CliDeps,
  api: CliFactoryClient,
  projectFlag?: string,
): Promise<Project> => {
  const { items } = await api.projects.list();
  if (projectFlag !== undefined && projectFlag.length > 0) {
    const matched = items.find(
      (project) => project.id === projectFlag || project.name === projectFlag,
    );
    if (matched === undefined) {
      throw new CliError(
        `project "${projectFlag}" not found; run \`gc project ls\``,
      );
    }
    return matched;
  }
  let rawRoot: string;
  try {
    rawRoot = await repoRootOf(deps);
  } catch {
    throw new CliError(NOT_IN_PROJECT_ERROR);
  }
  const root = realpathSync(rawRoot);
  const existing = items.find((project) => project.rootPath === root);
  if (existing !== undefined) return existing;
  const created = await api.projects.create({
    name: uniqueProjectName(root, items),
    adapter: 'git-forge',
    rootPath: root,
    maxCells: 1,
  });
  return created.project;
};
