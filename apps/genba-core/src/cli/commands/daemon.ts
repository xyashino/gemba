import { z } from 'zod';
import { EXIT } from '#domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { CliError, manifestOf, onSignalOf, repoRootOf } from '../context.ts';
import {
  DaemonAuthError,
  ensureDaemon,
  findDaemon,
  liveDaemonPidOf,
  requireDaemon,
  resolveProjectOf,
} from '../daemon-link.ts';

const STOP_TIMEOUT_MS = 10_000;
const POLL_MS = 100;
const MAX_CELLS = 32;

const eventSchema = z.object({
  type: z.string(),
  at: z.string(),
  order: z.string().optional(),
  station: z.string().optional(),
  status: z.string().optional(),
  detail: z.string().optional(),
});

const countOf = (value: string): number => {
  const count = Number(value);
  if (!/^\d+$/.test(value) || count > MAX_CELLS) {
    throw new CliError(`cell count must be 0-${MAX_CELLS}, found "${value}"`);
  }
  return count;
};

export const runStart = async (
  deps: CliDeps,
  requested: string | undefined,
): Promise<number> => {
  const manifest = await manifestOf(deps, await repoRootOf(deps));
  const count =
    requested === undefined ? manifest.defaults.cells : countOf(requested);
  const { api, url } = await ensureDaemon(deps);
  await api.cells.scale({ count });
  deps.out(
    `gc is running with ${count} cell(s) on port ${new URL(url).port}; follow it with \`gc watch\``,
  );
  return EXIT.ok;
};

export const runScale = async (
  deps: CliDeps,
  requested: string,
  options: { force?: boolean } = {},
): Promise<number> => {
  const count = countOf(requested);
  const { api } = await requireDaemon(deps);
  await api.cells.scale({
    count,
    ...(options.force ? { force: true } : {}),
  });
  deps.out(`scaled to ${count} cell(s)`);
  return EXIT.ok;
};

const waitForExit = async (deps: CliDeps, pid: number): Promise<void> => {
  const deadline = Date.now() + STOP_TIMEOUT_MS;
  while (deps.process.isAlive(pid)) {
    if (Date.now() > deadline) {
      throw new CliError(`daemon ${pid} did not exit`);
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
};

const stopByPid = async (deps: CliDeps): Promise<boolean> => {
  const pid = await liveDaemonPidOf(deps);
  if (pid === null) return false;
  deps.process.terminate(pid);
  await waitForExit(deps, pid);
  return true;
};

export const runStop = async (deps: CliDeps): Promise<number> => {
  let link;
  try {
    link = await findDaemon(deps);
  } catch (error) {
    if (error instanceof DaemonAuthError && (await stopByPid(deps))) {
      deps.out('gc stopped');
      return EXIT.ok;
    }
    throw error;
  }
  if (link === null) {
    deps.out(
      (await stopByPid(deps)) ? 'gc stopped' : 'no genba daemon is running',
    );
    return EXIT.ok;
  }
  await link.api.shutdown();
  await waitForExit(deps, link.health.pid);
  deps.out('gc stopped');
  return EXIT.ok;
};

export const runWatch = async (
  deps: CliDeps,
  { json, project }: { json: boolean; project?: string },
): Promise<number> => {
  const { api } = await requireDaemon(deps);
  const projectId =
    project !== undefined
      ? (await resolveProjectOf(deps, api, project)).id
      : undefined;
  const stop = new AbortController();
  const off = onSignalOf(deps, 'SIGINT', () => stop.abort());
  try {
    for await (const frame of api.events.stream(stop.signal, { projectId })) {
      const event = eventSchema.parse(frame.data);
      deps.out(
        json
          ? JSON.stringify(event)
          : [
              event.at.slice(11, 19),
              event.type,
              event.order,
              event.station,
              event.status,
              event.detail?.split('\n')[0],
            ]
              .filter(Boolean)
              .join(' '),
      );
    }
  } finally {
    off();
  }
  return EXIT.ok;
};
