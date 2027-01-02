import { join, relative } from 'node:path';
import type { JobOutcome } from '@repo/contracts/jobs.contract';
import type {
  OperatorRequest,
  OperatorSession,
} from '@repo/contracts/operator.contract';
import { operatorOf } from '@repo/line/line';
import type { AgentDefinition, OperatorStation } from '@repo/line/line';
import { logsCommandOf, workspaceLabelOf } from '@repo/line/cells';
import { toPosixPath } from '@repo/line/runtime-paths';
import type {
  OperatorHandler,
  OperatorResponse,
} from '../ports/operator.port.ts';
import type {
  RunHandle,
  RunnerReport,
  RunSpec,
} from '@repo/runners/runner.port';
import {
  buildAgentPrompt,
  checkpoint,
  existingPathsOf,
  preflightAgent,
  roleInputsOf,
  stationInputsOf,
} from './agent-prompt.ts';
import {
  createStatusObserver,
  endDetailOf,
  idleNudgeMessage,
} from './agent-status.ts';
import type {
  JobContext,
  ProcessEnd,
  WarmSession,
  Workspace,
} from './context.ts';
import {
  CellStopped,
  MAX_WARM_RETRIES,
  raceEnd,
  readIfPresent,
  roleOf,
  runTracked,
  stationDirOf,
} from './context.ts';
import {
  guardCheckViolations,
  guardViolations,
  readOutputs,
  restoreWorktree,
} from './guard-validator.ts';
import type { GuardTarget } from './guard-validator.ts';
import { operatorCommandOf } from './prompt.ts';
import type { StationInput } from './prompt.ts';

export const PROMPT_FILE = 'prompt.md';
const LOG_FILE = 'step.log';
export const CHECKPOINT_FILE = 'checkpoint';

// After an accepted report the agent gets this long to exit before it is stopped.
const EXIT_GRACE_MS = 10_000;
export const BLOCKED_DEBOUNCE_MS = 3_000;
export const IDLE_NUDGE_SETTLE_MS = 5_000;
export const JUDGE_PROFILE = 'doctor';

export type StationRun = {
  outcome: JobOutcome;
  /** what the order produced, for the run summary; never sent to the Factory */
  handoff?: { report: string; commit: string };
  agent?: AgentDefinition;
  report?: RunnerReport;
};

export type AgentRun = {
  outcome: JobOutcome;
  report?: RunnerReport;
};

export type AgentTask = {
  workspace: Workspace;
  stationId: string;
  agent: AgentDefinition;
  /** values for the ROLE.md inputs, without `operatorCommand` */
  inputs: Record<string, string>;
  stationInputs: readonly StationInput[];
  verbs: readonly string[];
  accept: (
    request: OperatorRequest,
    outputs: Readonly<Record<string, string | undefined>>,
  ) => JobOutcome | { refusal: string } | null;
};

type ActiveWarm = {
  handle: RunHandle;
  command: string;
  warmRetriesUsed: number;
  setHandler: (next: OperatorHandler) => void;
  setStatusHandler: (next: RunSpec['onStatus']) => void;
  closeEndpoint: () => Promise<void>;
};

const refused = (message: string): OperatorResponse => ({
  code: 409,
  type: 'invalid_state',
  message,
});

const guardFailed = (violations: string[]): OperatorResponse => ({
  code: 422,
  type: 'guard_failed',
  message: 'fix these and report again',
  violations,
});

const warmFeedbackMessage = (
  feedback: string,
  operatorCommand: string,
  promptPath: string,
): string =>
  `Retry feedback from the previous check:\n\n${feedback.trim()}\n\nUpdated instructions are in ${promptPath}. Fix the issues above and report again with ${operatorCommand}.`;

const isWarmEligible = (
  session: WarmSession | undefined,
  projectId: string,
  orderId: string,
  stationId: string,
  agent: AgentDefinition,
  feedback: string | null,
): session is WarmSession =>
  session !== undefined &&
  feedback !== null &&
  feedback.trim().length > 0 &&
  session.projectId === projectId &&
  session.orderId === orderId &&
  session.stationId === stationId &&
  session.runner === agent.runner &&
  session.model === agent.model &&
  session.profile === agent.profile &&
  session.permission === agent.permission &&
  session.warmRetriesUsed < MAX_WARM_RETRIES;

const buildAccept =
  (isJudge: boolean): AgentTask['accept'] =>
  (request, outputs) => {
    if (request.verb === 'block') {
      return { kind: 'blocked', reason: request.reason };
    }
    if (!isJudge) {
      return request.verb === 'done'
        ? { kind: 'passed', summary: request.summary }
        : null;
    }
    if (request.verb !== 'verdict') return null;
    if (request.verdict === 'pass') return { kind: 'passed' };
    const feedback = request.feedback ?? Object.values(outputs)[0]?.trim();
    return feedback
      ? { kind: 'failed', feedback }
      : { refusal: 'write the audit output or pass --feedback' };
  };

const disposeWarm = async (
  job: JobContext,
  handle: RunHandle,
  closeEndpoint: () => Promise<void>,
): Promise<void> => {
  job.warmSession?.set(undefined);
  await job.runner.abort(handle).catch(() => false);
  await closeEndpoint().catch(() => undefined);
  await job.trackRunner(null).catch(() => undefined);
};

export const runAgent = async (
  job: JobContext,
  task: AgentTask,
): Promise<AgentRun> => {
  const { workspace, stationId, agent } = task;
  const { profile, permission } = agent;
  const role = await roleOf(job, profile);
  const preflight = await preflightAgent(job, workspace, agent, role);
  if (!preflight.ok) return { outcome: preflight.outcome };

  const { order } = job.assignment;
  const stationDir = stationDirOf(workspace, stationId);
  // An output left by an earlier attempt must not satisfy this one.
  for (const { file } of Object.values(role.config.outputs)) {
    await job.fs.remove(join(stationDir, file));
  }
  const operatorCommand = operatorCommandOf(job.selfCommand);
  const prompt = await buildAgentPrompt({
    job,
    workspace,
    role,
    permission,
    inputs: task.inputs,
    stationInputs: task.stationInputs,
    verbs: task.verbs,
    ruleFiles: preflight.ruleFiles,
    skillFiles: preflight.skillFiles,
    stationDir,
    operatorCommand,
  });
  const promptPath = join(stationDir, PROMPT_FILE);
  await job.fs.writeText(promptPath, prompt);
  const isGit = job.assignment.project.adapter === 'git-forge';
  const target: GuardTarget = {
    role,
    workspace,
    stationDir,
    permission,
    startSha: isGit ? await job.git.headSha(workspace.path) : workspace.baseSha,
    stationId,
    ...(role.config.guards.appendOnly
      ? { existingPaths: await existingPathsOf(job, workspace, stationId) }
      : {}),
  };
  const reported = Promise.withResolvers<JobOutcome>();
  let accepted: JobOutcome | undefined;
  let observedSession: OperatorSession | undefined;
  let sinceIso: string | undefined;

  const handle = async (
    request: OperatorRequest,
  ): Promise<OperatorResponse> => {
    if (request.session !== undefined) observedSession = request.session;
    if (request.verb === 'context') return { code: 200, prompt };
    if (request.verb === 'read') {
      return { code: 200, outputs: await readOutputs(job, target) };
    }
    if (accepted !== undefined) return refused('a report was already accepted');
    const outcome = task.accept(request, await readOutputs(job, target));
    if (outcome === null) {
      return refused(`role "${profile}" cannot use "${request.verb}"`);
    }
    if ('refusal' in outcome) return guardFailed([outcome.refusal]);
    // A blocked agent may be unable to satisfy any guard.
    if (outcome.kind !== 'blocked') {
      const violations = await guardViolations(job, target);
      if (violations.length > 0) return guardFailed(violations);
      const checkViolations = await guardCheckViolations(job, target);
      if (checkViolations.length > 0) return guardFailed(checkViolations);
    }
    accepted = outcome;
    setTimeout(() => reported.resolve(outcome), EXIT_GRACE_MS).unref();
    return { code: 200, accepted: true };
  };

  const logPath = join(stationDir, LOG_FILE);
  // Each attempt is archived on its own, so its log starts empty.
  await job.fs.remove(logPath);
  const canWarm =
    job.runner.send !== undefined && job.warmSession !== undefined;
  let end: ProcessEnd | undefined;
  let activeHandle: RunHandle | undefined;
  const nudgeText = idleNudgeMessage(operatorCommand, task.verbs);
  const statusObserver = createStatusObserver(
    job,
    () => accepted !== undefined,
    async (event) => {
      if (activeHandle === undefined || job.runner.send === undefined) {
        return false;
      }
      // herdr-core rejects --if idle with exit 10 when status is done.
      const options =
        event.status === 'idle' ? { ifStatus: 'idle' as const } : undefined;
      return job.runner.send(activeHandle, nudgeText, options);
    },
    {
      blockedDebounceMs: BLOCKED_DEBOUNCE_MS,
      idleNudgeSettleMs: IDLE_NUDGE_SETTLE_MS,
    },
  );
  let activeWarm: ActiveWarm | undefined;

  if (canWarm) {
    const existing = job.warmSession!.get();
    if (
      isWarmEligible(
        existing,
        job.assignment.project.id,
        order.id,
        stationId,
        agent,
        job.assignment.feedback,
      )
    ) {
      if (job.signal.aborted) throw new CellStopped();
      observedSession ??= existing.session;
      existing.setHandler(handle);
      existing.setStatusHandler(statusObserver.onStatus);
      existing.warmRetriesUsed += 1;
      await job.note(
        'agent warm retry',
        `${agent.runner} ${agent.model ?? 'default'} ${existing.warmRetriesUsed}/${MAX_WARM_RETRIES}`,
      );
      const message = warmFeedbackMessage(
        job.assignment.feedback!,
        operatorCommand,
        promptPath,
      );
      sinceIso = new Date().toISOString();
      let sent = false;
      if (existing.lastStatus === 'idle') {
        sent = await job.runner.send!(existing.handle, message, {
          ifStatus: 'idle',
        }).catch(() => false);
      }
      if (!sent) {
        await job.runner.interrupt?.(existing.handle).catch(() => false);
        sent = await job.runner.send!(existing.handle, message).catch(
          () => false,
        );
      }
      if (sent) {
        activeHandle = existing.handle;
        activeWarm = {
          handle: existing.handle,
          command: existing.command,
          warmRetriesUsed: existing.warmRetriesUsed,
          setHandler: existing.setHandler,
          setStatusHandler: existing.setStatusHandler,
          closeEndpoint: existing.closeEndpoint,
        };
        try {
          end = await raceEnd(
            job,
            existing.handle,
            existing.command,
            agent.timeoutMs,
            reported.promise,
            statusObserver.blocked,
            statusObserver.silentIdle,
          );
        } catch (error) {
          statusObserver.cancel();
          await disposeWarm(job, existing.handle, existing.closeEndpoint);
          throw error;
        }
      } else {
        await job.warmSession!.teardown();
      }
    } else if (existing !== undefined) {
      await job.warmSession!.teardown();
    }
  }

  if (end === undefined) {
    await job.note(
      'agent start',
      `${agent.runner} ${agent.model ?? 'default'} ${permission}`,
    );
    const line = job.catalog.commandLine(
      agent.runner,
      toPosixPath(relative(workspace.path, promptPath)),
      { model: agent.model, permission, headless: false },
    );
    if (line === undefined) {
      throw new Error(
        `Runner "${agent.runner}" does not support interactive mode`,
      );
    }
    const baseSpec = {
      ...line,
      cwd: workspace.path,
      inherit: [
        ...job.catalog.authEnv(agent.runner),
        ...job.manifest.envAllowlist,
      ],
      logPath,
      pane: {
        workspace: workspaceLabelOf(
          job.manifest.project,
          job.repoRoot,
          job.cellId,
        ),
        tab: `${stationId}:${job.assignment.order.slug}`,
        logsCommand: logsCommandOf(job.selfCommand, job.cellId),
      },
    };
    if (canWarm) {
      let currentHandler: OperatorHandler = handle;
      let currentStatusHandler: RunSpec['onStatus'] = statusObserver.onStatus;
      const setHandler = (next: OperatorHandler): void => {
        currentHandler = next;
      };
      const setStatusHandler = (next: RunSpec['onStatus']): void => {
        currentStatusHandler = next;
      };
      const session = await job.operator.open((request) =>
        currentHandler(request),
      );
      const closeEndpoint = (): Promise<void> => job.operator.close();
      let startedHandle: RunHandle;
      try {
        if (job.signal.aborted) throw new CellStopped();
        sinceIso = new Date().toISOString();
        startedHandle = await job.runner.start({
          ...baseSpec,
          env: session.env,
          onStatus: (event) => currentStatusHandler?.(event),
        });
      } catch (error) {
        await closeEndpoint().catch(() => undefined);
        throw error;
      }
      activeHandle = startedHandle;
      activeWarm = {
        handle: startedHandle,
        command: line.command,
        warmRetriesUsed: 0,
        setHandler,
        setStatusHandler,
        closeEndpoint,
      };
      try {
        end = await raceEnd(
          job,
          startedHandle,
          line.command,
          agent.timeoutMs,
          reported.promise,
          statusObserver.blocked,
          statusObserver.silentIdle,
        );
      } catch (error) {
        statusObserver.cancel();
        await disposeWarm(job, startedHandle, closeEndpoint);
        throw error;
      }
    } else {
      const session = await job.operator.open(handle);
      try {
        sinceIso = new Date().toISOString();
        end = await runTracked(
          job,
          {
            ...baseSpec,
            env: session.env,
            onStatus: statusObserver.onStatus,
          },
          agent.timeoutMs,
          reported.promise,
          statusObserver.blocked,
          statusObserver.silentIdle,
        );
      } finally {
        statusObserver.cancel();
        await job.operator.close();
      }
    }
  }
  statusObserver.cancel();
  await job.note(
    'agent end',
    end.kind === 'exited' ? `exit ${end.exitCode}` : end.kind,
  );
  if (
    activeWarm !== undefined &&
    job.warmSession !== undefined &&
    (end.kind === 'blocked' || end.kind === 'silent_idle')
  ) {
    // Abort before reading step.log so herdr-core captures the screen tail first.
    await disposeWarm(job, activeWarm.handle, activeWarm.closeEndpoint);
    activeWarm = undefined;
  }
  const log = (await readIfPresent(job.fs, logPath)) ?? '';
  let outcome = accepted ?? endDetailOf(end, log);
  // The agent kept running after its report, so check again now that it is gone.
  if (accepted !== undefined && accepted.kind !== 'blocked') {
    const violations = await guardViolations(job, target);
    if (violations.length > 0) {
      outcome = {
        kind: 'failed',
        feedback: `the worktree broke the role guards after the report\n${violations.join('\n')}`,
      };
    }
  }
  if (activeWarm !== undefined && job.warmSession !== undefined) {
    const canPark =
      end.kind === 'signalled' &&
      (outcome.kind === 'passed' || outcome.kind === 'failed');
    if (canPark) {
      job.warmSession.set({
        handle: activeWarm.handle,
        projectId: job.assignment.project.id,
        orderId: order.id,
        stationId,
        runner: agent.runner,
        model: agent.model,
        profile: agent.profile,
        permission: agent.permission,
        command: activeWarm.command,
        warmRetriesUsed: activeWarm.warmRetriesUsed,
        lastStatus: statusObserver.lastStatus(),
        ...(observedSession !== undefined ? { session: observedSession } : {}),
        setHandler: activeWarm.setHandler,
        setStatusHandler: activeWarm.setStatusHandler,
        closeEndpoint: activeWarm.closeEndpoint,
      });
    } else {
      await disposeWarm(job, activeWarm.handle, activeWarm.closeEndpoint);
    }
  }
  if (isGit && permission === 'read') await restoreWorktree(job, target);
  const parseContext = {
    ...(observedSession !== undefined
      ? {
          sessionId: observedSession.id,
          ...(observedSession.appDataDir !== undefined
            ? { appDataDir: observedSession.appDataDir }
            : {}),
        }
      : {}),
    ...(sinceIso !== undefined ? { sinceIso } : {}),
    ...(agent.model !== undefined ? { model: agent.model } : {}),
    ...(job.manifest.pricing !== undefined
      ? { pricing: job.manifest.pricing }
      : {}),
  };
  return {
    outcome,
    report: job.catalog.parseOutput(agent.runner, log, parseContext),
  };
};

export const runOperatorStation = async (
  job: JobContext,
  workspace: Workspace,
  station: OperatorStation,
): Promise<StationRun> => {
  const agent = operatorOf(job.line, station);
  const isJudge = agent.profile === JUDGE_PROFILE;
  const { outcome: judged, report } = await runAgent(job, {
    workspace,
    stationId: station.id,
    agent,
    inputs: await roleInputsOf(job, workspace, agent.profile),
    stationInputs: await stationInputsOf(job, workspace, station),
    verbs: isJudge
      ? ['verdict pass', 'verdict fail', 'block "<reason>"']
      : ['done', 'block "<reason>"'],
    accept: buildAccept(isJudge),
  });
  const isGit = job.assignment.project.adapter === 'git-forge';
  const outcome: JobOutcome =
    judged.kind === 'passed' && isJudge
      ? {
          ...judged,
          evidence: [
            {
              kind: 'audit',
              name: 'audit',
              commit: isGit
                ? await job.git.headSha(workspace.path)
                : workspace.baseSha,
            },
          ],
        }
      : judged;
  const role = await roleOf(job, agent.profile);
  if (
    isGit &&
    outcome.kind === 'passed' &&
    agent.permission === 'write' &&
    !role.config.guards.preserveCommits
  ) {
    await checkpoint(
      job,
      workspace,
      agent.profile,
      stationDirOf(workspace, station.id),
      CHECKPOINT_FILE,
    );
  }
  return { outcome, agent, report };
};
