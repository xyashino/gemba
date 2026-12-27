import { basename, join } from 'node:path';
import type { JobAssignment } from '@repo/contracts/jobs.contract';
import {
  runDirOf,
  runFailuresPathOf,
  runSummaryPathOf,
} from '@repo/line/cells';
import { formatRunSummary } from '@repo/line/memory';
import type { RunSummary } from '@repo/line/memory';
import { CELL_DIR } from '@repo/line/runtime-paths';
import { redactSecrets } from '@repo/line/secrets';
import {
  DELIVER_STATION,
  ESCALATE_STATION,
  isSideStation,
} from '@repo/line/stations';
import type { ClockPort } from '@repo/os-kit/ports/clock.port';
import type { FsPort } from '@repo/os-kit/ports/fs.port';
import type { CellDeps } from './context.ts';
import type { StationRun } from './station-operator.ts';
import { WORKTREE_LOG, worktreePathOf } from './worktree.ts';

const MAX_FAILURE_CHARS = 500;
const MAX_CONTEXT_CHARS = 2000;
const ARCHIVE_ERROR_FILE = 'error.txt';
const OPTIONAL_LOG_FILES: ReadonlySet<string> = new Set([
  'step.log',
  'gate.log',
]);
const FAILURE_KINDS: ReadonlySet<string> = new Set([
  'failed',
  'blocked',
  'env_error',
  'resolved',
]);

export type ArchiveDeps = {
  repoRoot: string;
  fs: FsPort;
  clock: ClockPort;
};

const withWarning = (
  result: string,
  warning: string | null | undefined,
): string => {
  if (!warning) return result;
  return result === ''
    ? `warning: ${warning}`
    : `${result}; warning: ${warning}`;
};

const listOrNote = async (
  deps: ArchiveDeps,
  dir: string,
  note: CellDeps['note'],
): Promise<string[]> => {
  try {
    return await deps.fs.filesAt(dir);
  } catch (error) {
    await note('archive failed', `${basename(dir)}: ${String(error)}`);
    return [];
  }
};

// Copies what the station wrote out of the worktree, which delivery removes.
const archive = async (
  deps: ArchiveDeps,
  { job, order }: JobAssignment,
  note: CellDeps['note'],
): Promise<void> => {
  const cellDir = join(worktreePathOf(deps.repoRoot, order.slug), CELL_DIR);
  const target = join(deps.repoRoot, runDirOf(order.id, job.stationId, job.id));
  const stationDir = join(cellDir, job.stationId);
  const files = [
    ...(await listOrNote(deps, stationDir, note)),
    ...(await listOrNote(deps, join(cellDir, WORKTREE_LOG), note)),
  ];
  for (const file of files) {
    // Pane launchers hold the operator token.
    if (/\.sh(\.|$)/.test(file)) continue;
    const name = basename(file);
    try {
      await deps.fs.writeText(
        join(target, name),
        redactSecrets(await deps.fs.readText(file)),
        0o600,
      );
    } catch (error) {
      if (
        OPTIONAL_LOG_FILES.has(name) &&
        !(await deps.fs.exists(file).catch(() => false))
      ) {
        continue;
      }
      await note('archive failed', `${name}: ${String(error)}`);
    }
  }
};

const failuresOf = async (
  deps: ArchiveDeps,
  orderId: string,
): Promise<string[]> => {
  const path = join(deps.repoRoot, runFailuresPathOf(orderId));
  return (await deps.fs.exists(path))
    ? (await deps.fs.readText(path)).split('\n').filter(Boolean)
    : [];
};

// The warning goes into the timeline with the result, so `genba run` shows it.
export const reasonOf = (outcome: StationRun['outcome']): string => {
  switch (outcome.kind) {
    case 'failed':
      return outcome.feedback;
    case 'blocked':
      return outcome.reason;
    case 'env_error':
      return outcome.detail;
    case 'resolved':
      return outcome.resolution;
    case 'passed':
      return withWarning(
        outcome.prUrl ?? outcome.summary ?? '',
        outcome.warning,
      );
    case 'escalated':
      return withWarning(outcome.issueUrl ?? '', outcome.warning);
  }
};

export const archiveOrNote = (
  deps: ArchiveDeps,
  assignment: JobAssignment,
  note: CellDeps['note'],
): Promise<void> =>
  archive(deps, assignment, note).catch((error: unknown) =>
    note('archive failed', String(error)),
  );

export const archiveError = async (
  deps: ArchiveDeps,
  { job, order }: JobAssignment,
  error: unknown,
  note: CellDeps['note'],
): Promise<void> => {
  const message =
    error instanceof Error ? error.message.trim() : String(error).trim();
  if (message === '') return;
  const target = join(deps.repoRoot, runDirOf(order.id, job.stationId, job.id));
  await deps.fs
    .writeText(
      join(target, ARCHIVE_ERROR_FILE),
      `${redactSecrets(message)}\n`,
      0o600,
    )
    .catch((writeError: unknown) =>
      note('archive failed', `${ARCHIVE_ERROR_FILE}: ${String(writeError)}`),
    );
};

// Retries leave no trace in the final summary, so each failure is kept as it happens.
export const recordFailure = async (
  deps: ArchiveDeps,
  { job, order }: JobAssignment,
  outcome: StationRun['outcome'],
): Promise<void> => {
  if (!FAILURE_KINDS.has(outcome.kind)) return;
  const reason = redactSecrets(reasonOf(outcome))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_FAILURE_CHARS);
  await deps.fs.appendText(
    join(deps.repoRoot, runFailuresPathOf(order.id)),
    `${job.stationId} attempt ${job.attempt} ${outcome.kind}: ${reason}\n`,
  );
};

export const writeRunSummary = async (
  deps: ArchiveDeps,
  assignment: JobAssignment,
  { outcome, handoff }: StationRun,
): Promise<void> => {
  const { job, order, steps, incident } = assignment;
  const isDelivered =
    job.stationId === DELIVER_STATION && outcome.kind === 'passed';
  const isEscalated =
    job.stationId === ESCALATE_STATION && outcome.kind === 'escalated';
  if (!isDelivered && !isEscalated) return;
  const stations = steps
    .filter(
      (step) =>
        step.attemptsUsed > 0 &&
        !isSideStation(step.stationId) &&
        step.stationId !== job.stationId,
    )
    .map(({ stationId, status, attemptsUsed }) => ({
      stationId,
      status,
      attemptsUsed,
    }));
  const notes = [
    ...(isDelivered && outcome.prUrl ? [`pr ${outcome.prUrl}`] : []),
    ...(isEscalated && incident?.summary ? [incident.summary] : []),
    ...(isEscalated && incident?.diagnosis ? [incident.diagnosis] : []),
    ...(await failuresOf(deps, order.id)),
  ];
  // Redacted before the cut, which could otherwise leave half a token unmatched.
  const context = [
    { heading: 'Order', text: order.body },
    { heading: 'Report', text: handoff?.report ?? '' },
    { heading: 'Commit', text: handoff?.commit ?? '' },
  ].map(({ heading, text }) => ({
    heading,
    text: redactSecrets(text).trim().slice(0, MAX_CONTEXT_CHARS),
  }));
  const record: RunSummary = {
    orderId: order.id,
    slug: order.slug,
    title: order.title,
    line: order.line,
    outcome: isDelivered ? 'delivered' : 'escalated',
    ...(isDelivered && outcome.prNumber !== undefined
      ? { prNumber: outcome.prNumber }
      : {}),
    ...(isDelivered && outcome.prUrl ? { prUrl: outcome.prUrl } : {}),
    recordedAt: new Date(deps.clock.now()).toISOString(),
    stations,
    notes,
  };
  const markdown = formatRunSummary(record, context);
  await deps.fs.writeText(
    join(deps.repoRoot, runSummaryPathOf(order.id)),
    redactSecrets(markdown),
    0o600,
  );
};
