import { join } from 'node:path';
import { memoryProblemsOf } from '../domain/memory.ts';
import {
  decisionsDirOf,
  knowledgeDirOf,
  notesDirOf,
  toPosixPath,
} from '@repo/line/runtime-paths';
import { validateRoleGuards } from '../domain/role.ts';
import type { RoleDefinition, RoleGuardSnapshot } from '../domain/role.ts';
import type { JobContext, Workspace } from './context.ts';
import { readIfPresent, runTracked, tailOf } from './context.ts';

const GUARD_LOG_FILE = 'guard.log';
const MEMORY_STATION_ID = 'memory';
const CONSOLIDATOR_ROLE_ID = 'consolidator';

export type GuardTarget = {
  role: RoleDefinition;
  workspace: Workspace;
  stationDir: string;
  permission: 'read' | 'write';
  /** HEAD when the station started: changes are measured from here */
  startSha: string;
  stationId?: string;
  existingPaths?: ReadonlySet<string>;
};

const memoryStationPathViolations = (
  memoryDir: string,
  changedPaths: readonly string[],
): string[] => {
  const knowledgePrefix = `${knowledgeDirOf(memoryDir)}/`;
  const notesPrefix = `${notesDirOf(memoryDir)}/`;
  const decisionsPrefix = `${decisionsDirOf(memoryDir)}/`;
  const violations: string[] = [];
  for (const rawPath of changedPaths) {
    const path = toPosixPath(rawPath);
    if (path.startsWith(knowledgePrefix)) {
      violations.push(`memory station cannot modify knowledge path "${path}"`);
    } else if (
      !path.startsWith(notesPrefix) &&
      !path.startsWith(decisionsPrefix)
    ) {
      violations.push(
        `path "${path}" is outside allowed memory paths (${notesPrefix}**, ${decisionsPrefix}**)`,
      );
    }
  }
  return violations;
};

const memoryViolations = async (
  job: JobContext,
  workspace: Workspace,
  changedPaths: readonly string[],
  existingPaths?: ReadonlySet<string>,
  preserveCommits = false,
): Promise<string[]> => {
  const { memory } = job.manifest;
  if (!memory.enabled) return [];
  const changed = changedPaths.filter((path) =>
    path.startsWith(`${memory.dir}/`),
  );
  if (changed.length === 0) return [];
  const problems = await memoryProblemsOf(job.fs, workspace.path, memory.dir);
  const decisionsPrefix = `${decisionsDirOf(memory.dir)}/`;
  const notesPrefix = `${notesDirOf(memory.dir)}/`;
  // A station adding only decisions or new notes cannot fix other pages, so it answers for its own files.
  const decisionsOnly = changed.every((path) =>
    path.startsWith(decisionsPrefix),
  );
  const newAppendOnlyOnly =
    existingPaths !== undefined &&
    changed.every(
      (path) =>
        (path.startsWith(decisionsPrefix) || path.startsWith(notesPrefix)) &&
        !existingPaths.has(toPosixPath(path)),
    );
  // Otherwise every page is checked: a removed file can break pages nobody edited.
  return decisionsOnly || newAppendOnlyOnly || preserveCommits
    ? problems.filter((problem) =>
        changed.some(
          (path) =>
            problem.endsWith(`in ${path}`) || problem.includes(`in ${path} `),
        ),
      )
    : problems;
};

export const readOutputs = async (
  job: JobContext,
  { role, stationDir }: GuardTarget,
): Promise<RoleGuardSnapshot['outputs']> =>
  Object.fromEntries(
    await Promise.all(
      Object.values(role.config.outputs).map(async ({ file }) => [
        file,
        await readIfPresent(job.fs, join(stationDir, file)),
      ]),
    ),
  );

const consolidatorRoleFor = (
  role: RoleDefinition,
  memoryDir: string,
): RoleDefinition => {
  if (role.prompt.id !== CONSOLIDATOR_ROLE_ID) return role;
  return {
    ...role,
    config: {
      ...role.config,
      guards: {
        ...role.config.guards,
        allowPaths: [`${memoryDir}/**`],
        forbidPaths: [
          ...role.config.guards.forbidPaths,
          `${decisionsDirOf(memoryDir)}/**`,
        ],
      },
    },
  };
};

export const guardViolations = async (
  job: JobContext,
  target: GuardTarget,
): Promise<string[]> => {
  const { workspace, startSha, role } = target;
  const branch = await job.git.currentBranch(workspace.path);
  const changedPaths = await job.git.changedPaths(workspace.path, startSha);
  const effectiveRole = consolidatorRoleFor(role, job.manifest.memory.dir);
  const preserveCommits = effectiveRole.config.guards.preserveCommits;
  const [rebaseInProgress, isClean] = preserveCommits
    ? await Promise.all([
        job.git.isRebaseInProgress(workspace.path),
        job.git.isClean(workspace.path),
      ])
    : [undefined, undefined];
  const violations = [
    ...validateRoleGuards(
      effectiveRole,
      {
        changedPaths,
        orderPaths: await job.git.changedPaths(
          workspace.path,
          workspace.baseSha,
        ),
        existingPaths: target.existingPaths,
        outputs: await readOutputs(job, target),
        rebaseInProgress,
        isClean,
      },
      target.permission,
    ),
    ...(target.stationId === MEMORY_STATION_ID
      ? memoryStationPathViolations(job.manifest.memory.dir, changedPaths)
      : []),
    ...(await memoryViolations(
      job,
      workspace,
      changedPaths,
      target.existingPaths,
      preserveCommits,
    )),
  ];
  return branch === workspace.branch
    ? violations
    : [
        `the worktree must stay on branch ${workspace.branch}, found ${branch}`,
        ...violations,
      ];
};

export const guardCheckViolations = async (
  job: JobContext,
  target: GuardTarget,
): Promise<string[]> => {
  const { checks } = target.role.config.guards;
  if (checks.length === 0) return [];
  const logPath = join(target.stationDir, GUARD_LOG_FILE);
  await job.fs.remove(logPath);
  const violations: string[] = [];
  for (const check of checks) {
    await job.fs.appendText(logPath, `$ ${check.exec}\n`);
    await job.note('guard start', check.exec);
    const end = await runTracked(
      job,
      {
        command: 'sh',
        args: ['-c', check.exec],
        cwd: target.workspace.path,
        env: {},
        inherit: job.manifest.envAllowlist,
        logPath,
      },
      check.timeoutMs,
    );
    if (end.kind !== 'exited' || end.exitCode !== 0) {
      const cause =
        end.kind === 'exited' ? `exited ${end.exitCode}` : 'timed out';
      const log = (await readIfPresent(job.fs, logPath)) ?? '';
      violations.push(`guard check \`${check.exec}\` ${cause}\n${tailOf(log)}`);
    }
  }
  return violations;
};

export const restoreWorktree = async (
  job: JobContext,
  { workspace, startSha }: GuardTarget,
): Promise<void> => {
  await job.git.resetHard(workspace.path, startSha);
  await job.git.discardChanges(workspace.path);
};
