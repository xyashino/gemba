import { join } from 'node:path';
import type { Evidence } from '@repo/contracts/orders.contract';
import { operatorOf } from '@repo/line/line';
import { decisionsDirOf, PR_TEMPLATE_PATH } from '@repo/line/runtime-paths';
import type { Section } from '../domain/description.ts';
import { decisionOf } from '../domain/pr-body.ts';
import type {
  AuditRun,
  CompletedStation,
  DecisionEntry,
} from '../domain/pr-body.ts';
import { DEFAULT_PR_TEMPLATE } from '../domain/pr-template.ts';
import type { CommitRecord } from '../ports/git.port.ts';
import type { JobContext, Workspace } from './context.ts';
import { readIfPresent, roleOf, stationDirOf } from './context.ts';
import { CHECKPOINT_FILE, JUDGE_PROFILE } from './station-operator.ts';
import { recordReplaceable, replacedBy } from './worktree.ts';

export const sourceOf = async (
  job: JobContext,
  workspace: Workspace,
  reference: string,
): Promise<string> => {
  const [stationId = '', output = ''] = reference.split('.');
  const station = job.line.stations.find((entry) => entry.id === stationId);
  const file =
    station?.kind === 'operator'
      ? (await roleOf(job, operatorOf(job.line, station).profile)).config
          .outputs[output]?.file
      : undefined;
  if (file === undefined) return '';
  const path = join(stationDirOf(workspace, stationId), file);
  return (await readIfPresent(job.fs, path)) ?? '';
};

// Read from the repo root, never the order worktree, like lines and roles.
export const templateOf = async (job: JobContext): Promise<string> =>
  (await readIfPresent(job.fs, join(job.repoRoot, PR_TEMPLATE_PATH))) ??
  DEFAULT_PR_TEMPLATE;

export const changesOf = (commitText: string): string =>
  commitText.trim().split('\n').slice(1).join('\n').trim();

export const textsOf = (sections: readonly Section[]): string =>
  sections.map((section) => section.text).join('\n');

export const decisionsOf = async (
  job: JobContext,
  workspace: Workspace,
): Promise<DecisionEntry[]> => {
  const added = await job.git.addedPaths(
    workspace.path,
    workspace.baseSha,
    decisionsDirOf(job.manifest.memory.dir),
  );
  return Promise.all(
    added.map(async (path) =>
      decisionOf(
        path,
        (await readIfPresent(job.fs, join(workspace.path, path))) ?? '',
      ),
    ),
  );
};

export const auditOf = async (
  job: JobContext,
  workspace: Workspace,
  evidence: readonly Evidence[],
): Promise<AuditRun | null> => {
  const judge = job.line.stations.find(
    (station) =>
      station.kind === 'operator' &&
      operatorOf(job.line, station).profile === JUDGE_PROFILE,
  );
  if (judge === undefined) return null;
  const verdict = evidence.find((entry) => entry.kind === 'audit');
  if (verdict === undefined) return null;
  return {
    commit: verdict.commit,
    output: await sourceOf(job, workspace, `${judge.id}.audit`),
  };
};

// A station's checkpoint commit is the one its checkpoint file names; a station without one has no change.
export const completedOf = async (
  job: JobContext,
  workspace: Workspace,
  stationIds: readonly string[],
  commits: readonly CommitRecord[],
): Promise<CompletedStation[]> =>
  Promise.all(
    stationIds.map(async (stationId): Promise<CompletedStation> => {
      const sha = (
        await readIfPresent(
          job.fs,
          join(stationDirOf(workspace, stationId), CHECKPOINT_FILE),
        )
      )?.trim();
      const commit = commits.find((entry) => entry.sha === sha);
      if (commit === undefined)
        return { stationId, subject: null, changes: '' };
      const [subject = '', ...rest] = commit.message.trim().split('\n');
      return {
        stationId,
        subject: subject.trim() || null,
        changes: rest.join('\n').trim(),
      };
    }),
  );

export const pushBranch = async (
  job: JobContext,
  workspace: Workspace,
): Promise<void> => {
  await job.git.push(
    workspace.path,
    workspace.branch,
    (await replacedBy(job, workspace.path)) ?? job.replacesSha,
  );
  await recordReplaceable(
    job,
    workspace.path,
    await job.git.headSha(workspace.path),
  );
};
