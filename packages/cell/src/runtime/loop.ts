import { join } from 'node:path';
import type { JobAssignment } from '@repo/contracts/jobs.contract';
import type { CellFactoryClient } from '@repo/factory-client/cell-client';
import { ApiError, ApiUnreachableError } from '@repo/factory-client/errors';
import {
  DELIVER_STATION,
  ESCALATE_STATION,
  MECHANIC_STATION,
} from '@repo/line/stations';
import { hostTimelinePathOf, timelinePathOf } from '@repo/line/cells';
import { timelineLineOf } from '@repo/line/timeline';
import { redactSecrets, redactStrings } from '@repo/line/secrets';
import type { ClockPort } from '@repo/os-kit/ports/clock.port';
import type {
  CellDeps,
  JobContext,
  WarmSession,
  WarmSessionHolder,
} from './context.ts';
import type { LineDefinition } from '@repo/line/line';
import { CellStopped, deliversOf, loadLine, loadManifest } from './context.ts';
import { writeLocalRun } from './local-run.ts';
import {
  archiveError,
  archiveOrNote,
  reasonOf,
  recordFailure,
  writeRunSummary,
} from './loop-archive.ts';
import { adapterFor } from '../adapters/registry.ts';
import { runInspectionStation } from './station-inspection.ts';
import { runMechanicStation } from './station-mechanic.ts';
import { runOperatorStation } from './station-operator.ts';
import type { StationRun } from './station-operator.ts';

const IDLE_MS = 500;
const MAX_UNREACHABLE = 10;
const REPORT_TRIES = 5;

export type LoopDeps = Omit<CellDeps, 'note' | 'repoRoot'> & {
  cellId: string;
  repoRoot?: string;
  api: CellFactoryClient;
  clock: ClockPort;
  log: (line: string) => void;
};

// A Cell that cannot report would leave its job running forever; exiting makes the daemon requeue it.
class ReportLost extends Error {}

// A timeline that cannot be written must not stop the job.
const noteFor =
  (
    deps: Omit<CellDeps, 'note'> & Pick<LoopDeps, 'clock' | 'log'>,
    { job, order }: JobAssignment,
  ): CellDeps['note'] =>
  async (action, detail) => {
    try {
      const path =
        deps.hostDataDir === undefined
          ? join(deps.repoRoot, timelinePathOf(deps.cellId))
          : hostTimelinePathOf(deps.hostDataDir, deps.cellId);
      await deps.fs.appendText(
        path,
        timelineLineOf({
          at: new Date(deps.clock.now()).toISOString(),
          cell: deps.cellId,
          order: order.slug,
          station: job.stationId,
          job: job.id,
          action,
          detail: detail === undefined ? undefined : redactSecrets(detail),
        }),
      );
    } catch (error) {
      deps.log(`timeline not written: ${String(error)}`);
    }
  };

const runStation = async (job: JobContext): Promise<StationRun> => {
  const { stationId } = job.assignment.job;
  const adapters = adapterFor(job.assignment.project.adapter);
  if (stationId === ESCALATE_STATION) {
    const escalated = await adapters.delivery.escalate(
      job,
      job.assignment.incident,
    );
    return escalated.run;
  }
  if (stationId === MECHANIC_STATION) {
    const prepared = await adapters.workspace.prepare(job);
    return runMechanicStation(job, prepared.workspace);
  }
  const prepared = await adapters.workspace.prepare(job, {
    changeover: true,
    runHook: true,
  });
  if (prepared.hookFailure !== undefined && prepared.hookFailure !== null) {
    await prepared.cleanup?.().catch(() => undefined);
    return { outcome: { kind: 'env_error', detail: prepared.hookFailure } };
  }
  try {
    if (stationId === DELIVER_STATION) {
      const delivered = await adapters.delivery.deliver(job, prepared);
      return delivered.run;
    }
    const station = job.line.stations.find((entry) => entry.id === stationId);
    if (station === undefined) {
      throw new Error(`line ${job.line.name} has no station ${stationId}`);
    }
    return station.kind === 'operator'
      ? await runOperatorStation(job, prepared.workspace, station)
      : await runInspectionStation(job, prepared.workspace, station);
  } finally {
    await prepared.cleanup?.().catch(() => undefined);
  }
};

const report = async (
  deps: LoopDeps,
  jobId: string,
  body: Parameters<CellFactoryClient['completeJob']>[1],
): Promise<void> => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await deps.api.completeJob(jobId, body);
      return;
    } catch (error) {
      // 409: the daemon already took the job back.
      if (error instanceof ApiError && error.status === 409) return;
      const reason = error instanceof Error ? error.message : String(error);
      deps.log(`report failed: ${reason}`);
      if (attempt >= REPORT_TRIES) throw new ReportLost(reason);
      await deps.clock.sleep(IDLE_MS * attempt);
    }
  }
};

const createWarmSessionHolder = (deps: LoopDeps): WarmSessionHolder => {
  let current: WarmSession | undefined;
  return {
    get: () => current,
    set: (session) => {
      current = session;
    },
    teardown: async () => {
      const session = current;
      if (session === undefined) return;
      current = undefined;
      await deps.runner.abort(session.handle).catch(() => false);
      await session.closeEndpoint().catch(() => undefined);
      await deps.trackRunner(null).catch(() => undefined);
    },
  };
};

const shouldTeardownBefore = (
  session: WarmSession,
  assignment: JobAssignment,
  line: LineDefinition,
): boolean => {
  if (session.projectId !== assignment.project.id) return true;
  if (session.orderId !== assignment.order.id) return true;
  const { stationId } = assignment.job;
  if (
    stationId === ESCALATE_STATION ||
    stationId === MECHANIC_STATION ||
    stationId === DELIVER_STATION
  ) {
    return true;
  }
  const station = line.stations.find((entry) => entry.id === stationId);
  if (station?.kind === 'inspection') return false;
  return stationId !== session.stationId;
};

const runJob = async (
  deps: LoopDeps,
  assignment: JobAssignment,
): Promise<void> => {
  const started = deps.clock.now();
  const { job, order, project } = assignment;
  const runOpts = order.runOptions ?? undefined;
  const effectiveDeps: Omit<CellDeps, 'note'> &
    Pick<LoopDeps, 'api' | 'clock' | 'log'> = {
    ...deps,
    repoRoot: project.rootPath || deps.repoRoot || '',
    deliver: deps.deliver ?? runOpts?.deliver,
    baseRef: deps.baseRef ?? runOpts?.baseRef,
    branch: deps.branch ?? runOpts?.branch,
    replacesSha: deps.replacesSha ?? runOpts?.replacesSha,
    skipOrderRemoval: deps.skipOrderRemoval ?? runOpts?.skipOrderRemoval,
    skipMemoryAutoUpdate:
      deps.skipMemoryAutoUpdate ?? runOpts?.skipMemoryAutoUpdate,
    fallbackLine: deps.fallbackLine ?? runOpts?.fallbackLine,
  };
  deps.log(`${order.slug} ${job.stationId} attempt ${job.attempt}`);
  const note = noteFor(effectiveDeps, assignment);
  await note('claim', `attempt ${job.attempt}`);
  let run: StationRun;
  let caughtError: unknown;
  try {
    const manifest = await loadManifest(
      effectiveDeps.fs,
      effectiveDeps.repoRoot,
    );
    const line = await loadLine(
      effectiveDeps.fs,
      effectiveDeps.repoRoot,
      order.line,
      manifest?.operators,
      effectiveDeps.fallbackLine,
      effectiveDeps.hostConfigDir,
    );
    const active = effectiveDeps.warmSession?.get();
    if (
      active !== undefined &&
      shouldTeardownBefore(active, assignment, line)
    ) {
      await effectiveDeps.warmSession?.teardown();
    }
    effectiveDeps.activeTarget?.set({
      orderId: order.slug,
      stationId: job.stationId,
    });
    const jobContext: JobContext = {
      ...effectiveDeps,
      note,
      assignment,
      manifest,
      line,
    };
    if (
      job.stationId !== ESCALATE_STATION &&
      job.stationId !== DELIVER_STATION
    ) {
      const syncStatus = adapterFor(project.adapter).delivery.syncStatus;
      if (syncStatus !== undefined) {
        const labelWarnings = await syncStatus(jobContext, 'running');
        for (const warning of labelWarnings) {
          deps.log(`${order.slug} label warning: ${warning}`);
        }
      }
    }
    run = await runStation(jobContext);
  } catch (error) {
    // A stopping Cell reports nothing: the daemon requeues the job once this process is gone.
    if (error instanceof CellStopped || deps.signal.aborted) {
      await deps.warmSession?.teardown();
      await archiveOrNote(effectiveDeps, assignment, note);
      await archiveError(effectiveDeps, assignment, error, note);
      return;
    }
    caughtError = error;
    run = {
      outcome: {
        kind: 'env_error',
        detail: error instanceof Error ? error.message : String(error),
      },
    };
  } finally {
    deps.activeTarget?.set(undefined);
  }
  deps.log(`${order.slug} ${job.stationId} -> ${run.outcome.kind}`);
  const seconds = Math.round(Math.max(deps.clock.now() - started, 0) / 1000);
  await note(run.outcome.kind, `${seconds}s ${reasonOf(run.outcome)}`.trim());
  await archiveOrNote(effectiveDeps, assignment, note);
  if (caughtError !== undefined) {
    await archiveError(effectiveDeps, assignment, caughtError, note);
  }
  if (job.stationId === DELIVER_STATION && run.outcome.kind === 'passed') {
    await deps.runner
      .closeFinished?.()
      .catch((error: unknown) => note('tab close failed', String(error)));
  }
  if (
    !deliversOf(effectiveDeps) &&
    (job.stationId === DELIVER_STATION || job.stationId === ESCALATE_STATION)
  ) {
    await writeLocalRun(effectiveDeps, {
      assignment,
      outcome: run.outcome,
      now: effectiveDeps.clock.now(),
    }).catch((error: unknown) => note('local run not written', String(error)));
  }
  await recordFailure(effectiveDeps, assignment, run.outcome).catch(
    (error: unknown) => note('failure not recorded', String(error)),
  );
  await writeRunSummary(effectiveDeps, assignment, run).catch(
    (error: unknown) => note('summary failed', String(error)),
  );
  await report(deps, job.id, {
    cellId: deps.cellId,
    durationMs: Math.max(deps.clock.now() - started, 0),
    runner: run.agent?.runner,
    model: run.agent?.model,
    session: run.report?.session,
    costUsd: run.report?.costUsd,
    usage: run.report?.usage,
    outcome: redactStrings(run.outcome),
  });
};

export const runCellLoop = async (input: LoopDeps): Promise<void> => {
  const base: LoopDeps = {
    ...input,
    log: (line) => input.log(redactSecrets(line)),
  };
  const warmSession = input.warmSession ?? createWarmSessionHolder(base);
  const deps: LoopDeps = { ...base, warmSession };
  let unreachable = 0;
  try {
    while (!deps.signal.aborted) {
      try {
        const reply = await deps.api.claim({ cellId: deps.cellId });
        unreachable = 0;
        if (reply.assignment === null) {
          await deps.clock.sleep(IDLE_MS);
        } else {
          await runJob(deps, reply.assignment);
        }
      } catch (error) {
        if (error instanceof ReportLost) return;
        if (error instanceof ApiUnreachableError) {
          unreachable += 1;
          if (unreachable >= MAX_UNREACHABLE) return;
        } else if (error instanceof ApiError && error.status === 401) {
          return;
        } else {
          deps.log(error instanceof Error ? error.message : String(error));
        }
        await deps.clock.sleep(IDLE_MS);
      }
    }
  } finally {
    await warmSession.teardown();
  }
};
