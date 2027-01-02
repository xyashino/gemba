import { EXIT } from '#domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { CliError } from '../context.ts';
import { parseCellCount, waitForProcessExit } from '../daemon-helpers.ts';
import { ensureDaemon, findDaemon } from '../daemon-link.ts';
import { backfillProjectRemoteUrls } from './projects.ts';

export type ServerStartOptions = {
  cells?: string;
  port?: string;
};

export type ServerStatusOptions = {
  json: boolean;
};

const parsePort = (value: string): number => {
  const port = Number(value);
  if (!/^\d+$/.test(value) || port < 1 || port > 65_535) {
    throw new CliError(`--port must be 1-65535, found "${value}"`);
  }
  return port;
};

export const runServerStart = async (
  deps: CliDeps,
  options: ServerStartOptions = {},
): Promise<number> => {
  const port = options.port !== undefined ? parsePort(options.port) : undefined;
  const cells =
    options.cells !== undefined ? parseCellCount(options.cells) : undefined;
  const { api, url } = await ensureDaemon(
    deps,
    port !== undefined ? { port } : {},
  );
  await backfillProjectRemoteUrls(deps, api);
  if (cells !== undefined) {
    await api.cells.scale({ count: cells });
  }
  const suffix = cells !== undefined ? ` with ${cells} cell(s)` : '';
  deps.out(`gc server running on ${url}${suffix}`);
  return EXIT.ok;
};

export const runServerStop = async (deps: CliDeps): Promise<number> => {
  const link = await findDaemon(deps);
  if (link === null) {
    deps.out('no gc server is running');
    return EXIT.ok;
  }
  await link.api.shutdown();
  await waitForProcessExit(deps, link.health.pid, 'gc server');
  deps.out('gc server stopped');
  return EXIT.ok;
};

export const runServerStatus = async (
  deps: CliDeps,
  options: ServerStatusOptions,
): Promise<number> => {
  const link = await findDaemon(deps);
  if (link === null) {
    const payload = { status: 'stopped' as const };
    deps.out(options.json ? JSON.stringify(payload) : 'stopped');
    return EXIT.ok;
  }
  const payload = {
    status: 'running' as const,
    url: link.url,
    host: link.health.host,
    pid: link.health.pid,
    projectsCount: link.health.projectsCount,
    eventSeq: link.health.eventSeq,
    desired: link.health.desired,
    crashLoop: link.health.crashLoop,
    cells: link.health.cells,
  };
  deps.out(
    options.json
      ? JSON.stringify(payload, null, 2)
      : `running  ${payload.url}  pid=${payload.pid}  host=${payload.host}  projects=${payload.projectsCount}  cells=${payload.cells.length}/${payload.desired}${payload.crashLoop ? '  crash-loop' : ''}`,
  );
  return EXIT.ok;
};
