import type { JobOutcome } from '@repo/contracts/jobs.contract';
import { redactSecrets } from '@repo/line/secrets';
import type {
  AgentStatus,
  AgentStatusEvent,
  RunSpec,
} from '@repo/runners/runner.port';
import type { JobContext, ProcessEnd } from './context.ts';
import { tailOf } from './context.ts';

const MAX_IDLE_NUDGES = 1;
const SPAWN_FAILED_EXIT = 127;

export type StatusObserverOptions = {
  blockedDebounceMs: number;
  idleNudgeSettleMs: number;
};

export type StatusObserver = {
  onStatus: NonNullable<RunSpec['onStatus']>;
  blocked: Promise<{ turn: number; msg?: string }>;
  silentIdle: Promise<{ turn: number }>;
  lastStatus: () => AgentStatus | undefined;
  cancel: () => void;
};

const statusDetailOf = (event: AgentStatusEvent): string => {
  const base = `${event.status} turn=${event.turn}`;
  const raw = event.msg === undefined ? base : `${base} ${event.msg}`;
  return redactSecrets(raw.replaceAll(/\s+/g, ' ').trim());
};

export const idleNudgeMessage = (
  operatorCommand: string,
  verbs: readonly string[],
): string => {
  const options = verbs.map((verb) => `${operatorCommand} ${verb}`).join(' | ');
  return `You finished your turn without reporting. Report your result now using one of: ${options}`;
};

export const createStatusObserver = (
  job: JobContext,
  isAccepted: () => boolean,
  sendNudge: (event: AgentStatusEvent) => Promise<boolean>,
  { blockedDebounceMs, idleNudgeSettleMs }: StatusObserverOptions,
): StatusObserver => {
  const blocked = Promise.withResolvers<{ turn: number; msg?: string }>();
  const silentIdle = Promise.withResolvers<{ turn: number }>();
  let blockedTimer: ReturnType<typeof setTimeout> | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let blockedResolved = false;
  let idleFailed = false;
  let nudgesSent = 0;
  let latestStatus: AgentStatus | undefined;

  const clearBlocked = (): void => {
    if (blockedTimer !== undefined) {
      clearTimeout(blockedTimer);
      blockedTimer = undefined;
    }
  };

  const clearIdle = (): void => {
    if (idleTimer !== undefined) {
      clearTimeout(idleTimer);
      idleTimer = undefined;
    }
  };

  const cancel = (): void => {
    clearBlocked();
    clearIdle();
  };

  const onStatus = (event: AgentStatusEvent): void => {
    latestStatus = event.status;
    void job.note('agent status', statusDetailOf(event));
    if (event.status !== 'blocked') {
      clearBlocked();
    } else if (!blockedResolved && !isAccepted()) {
      clearBlocked();
      blockedTimer = setTimeout(() => {
        blockedTimer = undefined;
        if (blockedResolved || isAccepted()) return;
        blockedResolved = true;
        blocked.resolve({
          turn: event.turn,
          ...(event.msg !== undefined ? { msg: event.msg } : {}),
        });
      }, blockedDebounceMs);
    }

    clearIdle();
    if (
      (event.status !== 'idle' && event.status !== 'done') ||
      event.turn <= 0 ||
      idleFailed ||
      isAccepted()
    ) {
      return;
    }
    idleTimer = setTimeout(() => {
      idleTimer = undefined;
      if (idleFailed || isAccepted()) return;
      if (nudgesSent < MAX_IDLE_NUDGES) {
        nudgesSent += 1;
        void sendNudge(event)
          .then((sent) => {
            if (sent) {
              void job.note(
                'agent idle nudge',
                `${event.status} turn=${event.turn}`,
              );
            }
          })
          .catch(() => undefined);
        return;
      }
      idleFailed = true;
      silentIdle.resolve({ turn: event.turn });
    }, idleNudgeSettleMs);
  };

  return {
    onStatus,
    blocked: blocked.promise,
    silentIdle: silentIdle.promise,
    lastStatus: () => latestStatus,
    cancel,
  };
};

export const endDetailOf = (end: ProcessEnd, log: string): JobOutcome => {
  if (end.kind === 'exited' && end.exitCode === SPAWN_FAILED_EXIT) {
    return { kind: 'env_error', detail: `the runner did not start\n${log}` };
  }
  if (end.kind === 'blocked') {
    const suffix = end.msg ? `: ${redactSecrets(end.msg)}` : '';
    const tail = tailOf(log);
    const body = tail.length > 0 ? `\n${tail}` : '';
    if (end.turn === 0) {
      return {
        kind: 'env_error',
        detail: `agent blocked at startup${suffix}${body}`,
      };
    }
    return {
      kind: 'blocked',
      reason: `agent blocked on turn ${end.turn}${suffix}${body}`,
    };
  }
  if (end.kind === 'silent_idle') {
    const tail = tailOf(log);
    const body = tail.length > 0 ? `\n${tail}` : '';
    return {
      kind: 'failed',
      feedback: `the agent became idle on turn ${end.turn} again after a nudge without calling \`genba operator\`${body}`,
    };
  }
  const cause =
    end.kind === 'timeout'
      ? 'the station timed out'
      : `the runner exited with code ${end.kind === 'exited' ? end.exitCode : 0}`;
  return {
    kind: 'failed',
    feedback: `${cause} before an accepted \`genba operator\` report\n${tailOf(log)}`,
  };
};
