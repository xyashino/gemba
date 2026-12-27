import { join, relative } from 'node:path';
import type { JobOutcome } from '@repo/contracts/jobs.contract';
import { checksOfLine, operatorOf } from '@repo/line/line';
import type { AgentDefinition, OperatorStation } from '@repo/line/line';
import { rankMemoryPages, relevantMemoryNotes } from '@repo/line/memory';
import { decisionsDirOf, toPosixPath } from '@repo/line/runtime-paths';
import {
  knowledgeIndexOf,
  notesIndexOf,
  resolveGuidance,
  skillIndexOf,
} from '../domain/guidance.ts';
import { guidanceOf, renderRole } from '../domain/role.ts';
import type { RoleDefinition } from '../domain/role.ts';
import type { JobContext, Workspace } from './context.ts';
import { readIfPresent, roleOf, stationDirOf, tailOf } from './context.ts';
import { orNone, promptFooter } from './prompt.ts';
import type { StationInput } from './prompt.ts';

const RULE_FILES: readonly string[] = [
  'AGENTS.md',
  'CLAUDE.md',
  'CONTRIBUTING.md',
  '.cursorrules',
  '.github/copilot-instructions.md',
];
const GATE_OUTPUT = 'gate';
const GATE_FILE = 'gate.log';
const CHECKPOINT_PREFIX = 'chore(genba):';

export type PreflightResult =
  | { ok: false; outcome: JobOutcome }
  | { ok: true; ruleFiles: string[]; skillFiles: string[] };

const adrNoteOf = (job: JobContext, permission: 'read' | 'write'): string =>
  job.line.deliver.requireAdr && permission === 'write'
    ? `\n\n## Decision Record\n\nDelivery needs exactly one new file in \`${decisionsDirOf(job.manifest.memory.dir)}/\` for the whole order, with \`summary\` and \`why\` frontmatter. Add it, or update the one an earlier attempt added.`
    : '';

const presentIn = async (
  job: JobContext,
  workspace: Workspace,
  paths: readonly string[],
): Promise<string[]> => {
  const found = await Promise.all(
    paths.map(async (path) =>
      (await job.fs.exists(join(workspace.path, path))) ? path : null,
    ),
  );
  return found.filter((path) => path !== null);
};

export const preflightAgent = async (
  job: JobContext,
  workspace: Workspace,
  agent: AgentDefinition,
  role: RoleDefinition,
): Promise<PreflightResult> => {
  const { profile, permission } = agent;
  if (!(await job.catalog.isInstalled(agent.runner))) {
    return {
      ok: false,
      outcome: {
        kind: 'env_error',
        detail: `runner "${agent.runner}" is not installed`,
      },
    };
  }
  if (permission === 'read' && !job.catalog.restrictsReadMode(agent.runner)) {
    return {
      ok: false,
      outcome: {
        kind: 'env_error',
        detail: `runner "${agent.runner}" cannot be restricted to read mode, so it cannot run role "${profile}"`,
      },
    };
  }
  if (
    permission === 'write' &&
    !(await job.git.hasAuthorIdentity(workspace.path))
  ) {
    return {
      ok: false,
      outcome: {
        kind: 'env_error',
        detail:
          'git author identity is not configured (run git config --global user.name and user.email)',
      },
    };
  }
  // Checked in the worktree, after `changeover.worktree` had its chance to generate them.
  const listed = guidanceOf(role, job.manifest);
  const rules = await resolveGuidance(job.fs, workspace.path, listed.rules);
  const skills = await resolveGuidance(job.fs, workspace.path, listed.skills);
  const missing = [...rules.missing, ...skills.missing];
  if (missing.length > 0) {
    return {
      ok: false,
      outcome: {
        kind: 'env_error',
        detail: `role "${profile}" requires missing files: ${missing.join(', ')}`,
      },
    };
  }
  return { ok: true, ruleFiles: rules.files, skillFiles: skills.files };
};

export const buildAgentPrompt = async ({
  job,
  workspace,
  role,
  permission,
  inputs,
  stationInputs,
  verbs,
  ruleFiles,
  skillFiles,
  stationDir,
  operatorCommand,
}: {
  job: JobContext;
  workspace: Workspace;
  role: RoleDefinition;
  permission: 'read' | 'write';
  inputs: Record<string, string>;
  stationInputs: readonly StationInput[];
  verbs: readonly string[];
  ruleFiles: readonly string[];
  skillFiles: readonly string[];
  stationDir: string;
  operatorCommand: string;
}): Promise<string> => {
  const { order } = job.assignment;
  const orderText = `${order.title}\n${order.body}`;
  const memory = job.manifest.memory.enabled
    ? {
        dir: job.manifest.memory.dir,
        pages: rankMemoryPages(
          await knowledgeIndexOf(
            job.fs,
            workspace.path,
            job.manifest.memory.dir,
          ),
          orderText,
        ),
        notes: relevantMemoryNotes(
          await notesIndexOf(job.fs, workspace.path, job.manifest.memory.dir),
          orderText,
        ),
      }
    : undefined;
  const guidance = {
    rules: [...ruleFiles],
    skills: await skillIndexOf(job.fs, workspace.path, [...skillFiles]),
    ...(memory !== undefined ? { memory } : {}),
    fallback: await presentIn(job, workspace, RULE_FILES),
  };
  return `${renderRole(role, {
    ...inputs,
    operatorCommand,
  })}\n\n${promptFooter(
    {
      guidance,
      role,
      workspace,
      stationDir,
      operatorCommand,
      inputs: stationInputs,
    },
    verbs,
  )}${adrNoteOf(job, permission)}\n`;
};

export const stationInputsOf = async (
  job: JobContext,
  workspace: Workspace,
  station: OperatorStation,
): Promise<StationInput[]> =>
  Promise.all(
    station.inputs.map(async (name) => {
      const [stationId = '', output = ''] = name.split('.');
      const source = job.line.stations.find((entry) => entry.id === stationId);
      const file =
        source?.kind === 'operator'
          ? (await roleOf(job, operatorOf(job.line, source).profile)).config
              .outputs[output]?.file
          : output === GATE_OUTPUT
            ? GATE_FILE
            : undefined;
      const content =
        file === undefined
          ? undefined
          : await readIfPresent(
              job.fs,
              join(stationDirOf(workspace, stationId), file),
            );
      return { name, content: tailOf(content ?? '') };
    }),
  );

export const roleInputsOf = async (
  job: JobContext,
  workspace: Workspace,
  roleName: string,
): Promise<Record<string, string>> => {
  const { order, feedback } = job.assignment;
  const role = await roleOf(job, roleName);
  const gate = job.line.stations.find((entry) => entry.kind === 'inspection');
  const values: Record<string, () => Promise<string>> = {
    order: async () => `# ${order.title}\n\n${order.body}`,
    checks: async () =>
      checksOfLine(job.line)
        .map((check) => `- \`${check}\``)
        .join('\n'),
    feedback: async () => feedback ?? '',
    diff: () => job.git.diffSince(workspace.path, workspace.baseSha),
    gateOutput: async () =>
      gate === undefined
        ? ''
        : tailOf(
            (await readIfPresent(
              job.fs,
              join(stationDirOf(workspace, gate.id), GATE_FILE),
            )) ?? '',
          ),
  };
  return Object.fromEntries(
    await Promise.all(
      Object.keys(role.prompt.input)
        .filter((name) => name !== 'operatorCommand')
        .map(async (name) => [name, orNone(await values[name]?.())]),
    ),
  );
};

export const existingPathsOf = async (
  job: JobContext,
  workspace: Workspace,
  stationId: string,
): Promise<ReadonlySet<string>> => {
  const base =
    stationId === 'memory'
      ? join(workspace.path, job.manifest.memory.dir)
      : workspace.path;
  const files = await job.fs.filesAt(base);
  return new Set(
    files.map((file) => toPosixPath(relative(workspace.path, file))),
  );
};

// The Line's checkpoint: each passed write station owns one commit. A retry amends
// it, so a rejected message or file can be fixed without the agent rewriting history.
export const checkpoint = async (
  job: JobContext,
  workspace: Workspace,
  roleName: string,
  stationDir: string,
  checkpointFile: string,
): Promise<void> => {
  const marker = join(stationDir, checkpointFile);
  // Only the commit genba made last is amended: anyone else's commit stays as it is.
  const amend =
    (await readIfPresent(job.fs, marker))?.trim() ===
    (await job.git.headSha(workspace.path));
  if (!amend && (await job.git.isClean(workspace.path))) return;
  const commit = (await roleOf(job, roleName)).config.outputs['commit'];
  const message =
    commit === undefined
      ? undefined
      : await readIfPresent(job.fs, join(stationDir, commit.file));
  await job.git.commitAll(
    workspace.path,
    message?.trim() || `${CHECKPOINT_PREFIX} ${job.assignment.order.slug}`,
    { amend },
  );
  await job.fs.writeText(marker, `${await job.git.headSha(workspace.path)}\n`);
};
