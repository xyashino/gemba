import { join } from 'node:path';
import { z } from 'zod';
import { cellIdOf, slotOf } from '@repo/line/cells';
import {
  CELLS_FILE,
  CELL_TOKEN_ENV,
  DAEMON_URL_ENV,
  REPO_ROOT_ENV,
} from '@repo/line/runtime-paths';
import type { FsPort } from '@repo/os-kit/ports/fs.port';
import type { ProcessPort } from '@repo/os-kit/ports/process.port';
import type { CellHomes } from './cell-homes.ts';
import type { FactoryContext } from '#application/core/context.ts';
import { InvalidState } from '#application/core/error-handling.ts';
import { nowOf } from '#application/core/context.ts';
import { requeueJob } from '../orders/requeue-job.ts';

// A stopping Cell first aborts its runner, which may itself take a SIGTERM and a SIGKILL window.
const STOP_WAIT_MS = 15_000;
const KILL_WAIT_MS = 5_000;
const POLL_MS = 50;
const CRASH_WINDOW_MS = 60_000;
const CRASH_LIMIT = 5;
const RESPAWN_BASE_MS = 500;
const RESPAWN_MAX_MS = 15_000;

const runnerSchema = z.object({
  pid: z.number().int().positive(),
  command: z.string(),
});
const savedSchema = z.array(
  z.object({
    cellId: z.string(),
    pid: z.number().int().positive(),
    runner: runnerSchema.nullable(),
  }),
);

export type RunnerProcess = z.infer<typeof runnerSchema>;

export type CellView = {
  cellId: string;
  pid: number;
  state: 'idle' | 'running' | 'draining';
  jobId: string | null;
  startedAt: string;
};

export type SupervisorDeps = {
  context: FactoryContext;
  process: ProcessPort;
  fs: FsPort;
  repoRoot: string;
  dataDir: string;
  daemonUrl: string;
  /** the argv that starts a Cell; its id is appended */
  cellCommand: readonly string[];
  newToken: () => string;
  homes: CellHomes;
};

export type Supervisor = {
  /** kills what a previous daemon left behind, then requeues its jobs */
  recover(): Promise<void>;
  scale(count: number, options?: { force?: boolean }): Promise<void>;
  /** one health pass: bury dead Cells, then respawn up to the target */
  reconcile(): Promise<void>;
  status(): Promise<{ desired: number; crashLoop: boolean; cells: CellView[] }>;
  cellOfToken(token: string): string | undefined;
  isStopping(cellId: string): boolean;
  setRunner(cellId: string, runner: RunnerProcess | null): void;
  /** stops the Cell working on a job; its replacement comes from the next reconcile */
  stopCellOfJob(jobId: string): Promise<void>;
  stopAll(): Promise<void>;
};

type Entry = {
  cellId: string;
  token: string;
  pid: number;
  runner: RunnerProcess | null;
  startedAt: string;
  stopping: boolean;
};

export const createSupervisor = (deps: SupervisorDeps): Supervisor => {
  const { context, process: processes, fs, dataDir } = deps;
  const cells = new Map<string, Entry>();
  const savedPath = join(dataDir, CELLS_FILE);
  let desired = 0;
  let exits: number[] = [];
  let crashLoop = false;
  let nextSpawnAt = 0;
  // Cells that died on their own: their replacement keeps the log.
  const crashed = new Set<string>();
  const { homes } = deps;
  let queue: Promise<unknown> = Promise.resolve();

  // Spawn, kill, and requeue never interleave.
  const exclusive = <T>(work: () => Promise<T>): Promise<T> => {
    const result = queue.then(work);
    queue = result.catch(() => undefined);
    return result;
  };

  const persist = async (): Promise<void> => {
    await fs.writeText(
      savedPath,
      `${JSON.stringify(
        [...cells.values()].map(({ cellId, pid, runner }) => ({
          cellId,
          pid,
          runner,
        })),
      )}\n`,
      0o600,
    );
  };

  const goneWithin = async (
    isAlive: () => boolean,
    timeoutMs: number,
  ): Promise<boolean> => {
    const deadline = context.clock.now() + timeoutMs;
    while (isAlive()) {
      if (context.clock.now() >= deadline) return false;
      await context.clock.sleep(POLL_MS);
    }
    return true;
  };

  const killRunner = async (runner: RunnerProcess | null): Promise<void> => {
    if (runner === null || !processes.isGroupAlive(runner.pid)) return;
    processes.signalGroup(runner.pid, 'SIGKILL');
    if (
      !(await goneWithin(
        () => processes.isGroupAlive(runner.pid),
        KILL_WAIT_MS,
      ))
    ) {
      throw new Error(`runner ${runner.pid} did not exit after SIGKILL`);
    }
  };

  const killProcess = async (pid: number): Promise<void> => {
    if (!processes.isAlive(pid)) return;
    processes.terminate(pid);
    if (await goneWithin(() => processes.isAlive(pid), STOP_WAIT_MS)) return;
    processes.forceKill(pid);
    if (!(await goneWithin(() => processes.isAlive(pid), KILL_WAIT_MS))) {
      throw new Error(`cell process ${pid} did not exit after SIGKILL`);
    }
  };

  const jobOf = async (cellId: string) =>
    (await context.store.activeJobs()).find((job) => job.cellId === cellId);

  const changed = (): void => {
    context.publish({
      type: 'cells',
      at: nowOf(context),
      detail: `${cells.size}/${desired}`,
    });
  };

  // Only reached once the Cell and its runner are confirmed dead.
  const release = async (cellId: string, refund: boolean): Promise<void> => {
    const job = await jobOf(cellId);
    if (job !== undefined) await requeueJob(context, job, refund);
    cells.delete(cellId);
    await persist();
    changed();
  };

  const stopCell = async (entry: Entry): Promise<void> => {
    entry.stopping = true;
    await killProcess(entry.pid);
    await killRunner(entry.runner);
    await release(entry.cellId, true);
  };

  const noteExit = (): void => {
    const now = context.clock.now();
    exits = [...exits.filter((at) => now - at < CRASH_WINDOW_MS), now];
    if (exits.length >= CRASH_LIMIT) {
      crashLoop = true;
      return;
    }
    nextSpawnAt =
      now + Math.min(RESPAWN_BASE_MS * 2 ** (exits.length - 1), RESPAWN_MAX_MS);
  };

  const freeCellId = (): string => {
    let slot = 1;
    while (cells.has(cellIdOf(slot))) slot += 1;
    return cellIdOf(slot);
  };

  // Removes everything left by Cells above the target, alive or not.
  const purge = async (above: number): Promise<void> => {
    for (const cellId of await homes.known()) {
      if (slotOf(cellId)! <= above || cells.has(cellId)) continue;
      await homes.close(cellId);
      crashed.delete(cellId);
    }
  };

  const spawnCell = async (): Promise<void> => {
    const cellId = freeCellId();
    try {
      await homes.open(cellId, { crashed: crashed.has(cellId) });
    } catch (error) {
      noteExit();
      throw new InvalidState(
        `cannot set up ${cellId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const token = deps.newToken();
    const [command = '', ...prefix] = deps.cellCommand;
    const pid = await processes.spawnDetached({
      command,
      args: [...prefix, cellId],
      env: {
        [CELL_TOKEN_ENV]: token,
        [DAEMON_URL_ENV]: deps.daemonUrl,
        [REPO_ROOT_ENV]: deps.repoRoot,
      },
      cwd: deps.repoRoot,
      logPath: join(dataDir, 'logs', `${cellId}.log`),
    });
    cells.set(cellId, {
      cellId,
      token,
      pid,
      runner: null,
      startedAt: nowOf(context),
      stopping: false,
    });
    crashed.delete(cellId);
    await homes.note(cellId, 'cell start', `pid ${pid}`);
    await persist();
    changed();
  };

  const bury = async (): Promise<void> => {
    for (const entry of Array.from(cells.values())) {
      if (processes.isAlive(entry.pid)) continue;
      await killRunner(entry.runner);
      await homes.note(
        entry.cellId,
        'cell crash',
        'its job goes back to the queue',
      );
      crashed.add(entry.cellId);
      await release(entry.cellId, false);
      noteExit();
    }
  };

  const fill = async (): Promise<void> => {
    while (
      !crashLoop &&
      cells.size < desired &&
      context.clock.now() >= nextSpawnAt
    ) {
      await spawnCell();
    }
  };

  const sortedAsc = (list: Entry[]): Entry[] =>
    [...list].sort((a, b) => slotOf(a.cellId)! - slotOf(b.cellId)!);

  const sortedDesc = (list: Entry[]): Entry[] =>
    [...list].sort((a, b) => slotOf(b.cellId)! - slotOf(a.cellId)!);

  // Stops excess idle cells first, then drains (or force-kills) excess running cells.
  const trim = async (force: boolean): Promise<void> => {
    if (force) {
      for (const entry of sortedDesc([...cells.values()])) {
        if (slotOf(entry.cellId)! > desired) await stopCell(entry);
      }
      return;
    }
    const activeJobs = await context.store.activeJobs();
    const busyCellIds = new Set(activeJobs.map((job) => job.cellId));
    const idleEntries = sortedDesc(
      [...cells.values()].filter((entry) => !busyCellIds.has(entry.cellId)),
    );
    for (const entry of idleEntries) {
      if (cells.size <= desired && !entry.stopping) continue;
      await stopCell(entry);
      await homes.close(entry.cellId);
      crashed.delete(entry.cellId);
    }
    const running = [...cells.values()].filter((entry) =>
      busyCellIds.has(entry.cellId),
    );
    const active = running.filter((entry) => !entry.stopping);
    if (active.length < desired) {
      let need = desired - active.length;
      for (const entry of sortedAsc(running.filter((e) => e.stopping))) {
        if (need === 0) break;
        entry.stopping = false;
        need -= 1;
      }
      changed();
      return;
    }
    let excess = active.length - desired;
    if (excess === 0) return;
    for (const entry of sortedDesc(active)) {
      if (excess === 0) break;
      entry.stopping = true;
      excess -= 1;
    }
    changed();
  };

  const reapDrained = async (): Promise<void> => {
    for (const entry of Array.from(cells.values())) {
      if (!entry.stopping || (await jobOf(entry.cellId)) !== undefined)
        continue;
      await stopCell(entry);
      await homes.close(entry.cellId);
      crashed.delete(entry.cellId);
    }
  };

  const recorded = async (pid: number, marker: string): Promise<boolean> =>
    (await processes.commandOf(pid))?.includes(marker) ?? false;

  const readSaved = async (): Promise<z.infer<typeof savedSchema>> =>
    (await fs.exists(savedPath))
      ? savedSchema.parse(JSON.parse(await fs.readText(savedPath)))
      : [];

  return {
    recover: () =>
      exclusive(async () => {
        for (const saved of await readSaved()) {
          if (await recorded(saved.pid, saved.cellId)) {
            await killProcess(saved.pid);
          }
          crashed.add(saved.cellId);
          // A pid that now runs something else was reused: leave it alone.
          const { runner } = saved;
          if (runner !== null) {
            const command = await processes.commandOf(runner.pid);
            if (command === null || command.includes(runner.command)) {
              await killRunner(runner);
            }
          }
        }
        for (const job of await context.store.activeJobs()) {
          await requeueJob(context, job, true);
        }
        await persist();
      }),
    scale: (count, options = {}) =>
      exclusive(async () => {
        desired = count;
        exits = [];
        crashLoop = false;
        nextSpawnAt = 0;
        await bury();
        await trim(options.force ?? false);
        await purge(count);
        await fill();
      }),
    reconcile: () =>
      exclusive(async () => {
        await bury();
        await reapDrained();
        await fill();
      }),
    status: async () => {
      const activeJobs = await context.store.activeJobs();
      const jobByCell = new Map(activeJobs.map((job) => [job.cellId, job]));
      return {
        desired,
        crashLoop,
        cells: [...cells.values()].map((entry) => {
          const job = jobByCell.get(entry.cellId);
          return {
            cellId: entry.cellId,
            pid: entry.pid,
            state: entry.stopping
              ? 'draining'
              : job === undefined
                ? 'idle'
                : 'running',
            jobId: job?.id ?? null,
            startedAt: entry.startedAt,
          };
        }),
      };
    },
    cellOfToken: (token) =>
      [...cells.values()].find((entry) => entry.token === token)?.cellId,
    isStopping: (cellId) => cells.get(cellId)?.stopping ?? true,
    setRunner: (cellId, runner) => {
      const entry = cells.get(cellId);
      if (entry === undefined) return;
      entry.runner = runner;
      void exclusive(persist);
    },
    stopCellOfJob: (jobId) =>
      exclusive(async () => {
        const cellId = (await context.store.findJob(jobId))?.cellId;
        const entry = cellId === undefined ? undefined : cells.get(cellId);
        if (entry !== undefined && (await jobOf(entry.cellId))?.id === jobId) {
          await stopCell(entry);
        }
      }),
    stopAll: () =>
      exclusive(async () => {
        desired = 0;
        await bury();
        await trim(true);
        await purge(0);
      }),
  };
};
