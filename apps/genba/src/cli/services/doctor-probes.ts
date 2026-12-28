import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createNodeFs } from '@repo/os-kit/fs/node-fs';
import { BUILTIN_ROLES } from '@repo/cell/builtin/registry';
import { guidanceKeyOf, resolveGuidance } from '@repo/cell/domain/guidance';
import type { GuidanceEntry } from '@repo/cell/domain/guidance';
import { memoryProblemsOf } from '@repo/cell/domain/memory';
import { guidanceOf, parseRole } from '@repo/cell/domain/role';
import { agentsOf, checksOfLine, parseLine } from '@repo/line/line';
import type { AgentDefinition, LineDefinition } from '@repo/line/line';
import type { RepoManifest } from '@repo/line/manifest';
import { parseMemoryPage } from '@repo/line/memory';
import { LINES_DIR, rolePathOf, toPosixPath } from '@repo/line/runtime-paths';
import type { CliDeps } from '../context.ts';
import { filesAt, listLineNames } from '../fs.ts';
import { mapLimit } from './concurrency.ts';

const GIT_DIFF_CONCURRENCY = 4;
// A verifiedAt starting with "--" would be read by git as an option, e.g. --output=<file>.
const COMMIT_ID = /^[0-9a-f]{4,40}$/i;

export type CheckLevel = 'ok' | 'warn' | 'fail';

export type DoctorCheck = { level: CheckLevel; name: string; detail: string };

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const runnerChecks = async (
  deps: CliDeps,
  agents: readonly AgentDefinition[],
): Promise<DoctorCheck[]> => {
  const names = [...new Set(agents.map((agent) => agent.runner))];
  return Promise.all(
    names.map(async (name): Promise<DoctorCheck> => {
      const check = (level: CheckLevel, detail: string): DoctorCheck => ({
        level,
        name: `runner ${name}`,
        detail,
      });
      if (!(await deps.catalog.isInstalled(name))) {
        return check('fail', 'not installed');
      }
      const reads = agents.some(
        (agent) => agent.runner === name && agent.permission === 'read',
      );
      if (reads && !deps.catalog.restrictsReadMode(name)) {
        return check('fail', 'cannot run read-only roles (no read mode)');
      }
      return name === 'claude'
        ? check('ok', 'installed; read mode denies edit tools, shell can write')
        : check(
            'warn',
            'installed; read mode and operator access are unverified',
          );
    }),
  );
};

export const lineChecks = async (
  deps: CliDeps,
  root: string,
  manifest: RepoManifest,
): Promise<DoctorCheck[]> => {
  const check = (level: CheckLevel, detail: string): DoctorCheck => ({
    level,
    name: 'lines and roles',
    detail,
  });
  const read = (path: string): string => readFileSync(join(root, path), 'utf8');
  const lineNamesList = listLineNames(root);
  if (lineNamesList.length === 0) {
    return [check('fail', `no line files in ${LINES_DIR}`)];
  }
  const problems: string[] = [];
  const guidance = new Map<string, GuidanceEntry>();
  const lines: LineDefinition[] = [];
  for (const name of lineNamesList) {
    const file = `${name}.yml`;
    try {
      lines.push(parseLine(read(`${LINES_DIR}/${file}`), manifest.operators));
    } catch (error) {
      problems.push(`${file}: ${messageOf(error)}`);
    }
  }
  const lineNames = new Set(lineNamesList);
  if (!lineNames.has(manifest.defaults.line)) {
    problems.push(
      `default line "${manifest.defaults.line}" is missing (${LINES_DIR}/${manifest.defaults.line}.yml)`,
    );
  }
  const agents = [
    ...lines.flatMap(agentsOf),
    ...Object.values(manifest.operators),
    manifest.mechanic,
  ];
  const roles = [...new Set(agents.map((agent) => agent.profile))];
  for (const role of roles) {
    try {
      const path = rolePathOf(role);
      const parsed = existsSync(join(root, path))
        ? parseRole(read(path), BUILTIN_ROLES)
        : Object.hasOwn(BUILTIN_ROLES, role)
          ? parseRole(BUILTIN_ROLES[role as keyof typeof BUILTIN_ROLES])
          : (() => {
              throw new Error(`missing ${path}`);
            })();
      const { rules, skills } = guidanceOf(parsed, manifest);
      for (const entry of [...rules, ...skills]) {
        guidance.set(guidanceKeyOf(entry), entry);
      }
    } catch (error) {
      problems.push(`role ${role}: ${messageOf(error)}`);
    }
  }
  const { files: present, missing } = await resolveGuidance(
    createNodeFs(),
    root,
    [...guidance.values()],
  );
  const unverified = lines
    .filter((line) => checksOfLine(line).length === 0)
    .map((line) => line.name);
  return [
    problems.length === 0
      ? check('ok', `${lineNamesList.length} lines, ${roles.length} roles`)
      : check('fail', problems.join('; ')),
    {
      // A warning: `changeover.worktree` may generate them in each worktree.
      level: missing.length === 0 ? 'ok' : 'warn',
      name: 'rules and skills',
      detail:
        missing.length === 0
          ? `${present.length} files present`
          : `missing here: ${missing.join(', ')}`,
    },
    {
      level: unverified.length === 0 ? 'ok' : 'warn',
      name: 'quality gates',
      detail:
        unverified.length === 0
          ? 'every line runs checks'
          : `no checks in: ${unverified.join(', ')}`,
    },
    ...(await runnerChecks(deps, agents)),
  ];
};

export const memoryCheck = async (
  deps: CliDeps,
  root: string,
  manifest: RepoManifest,
): Promise<DoctorCheck> => {
  if (!manifest.memory.enabled) {
    return { level: 'ok', name: 'memory', detail: 'disabled' };
  }
  const memoryDir = manifest.memory.dir;
  const files = filesAt(join(root, memoryDir)).filter((file) =>
    file.endsWith('.md'),
  );
  if (files.length === 0) {
    return { level: 'ok', name: 'memory', detail: 'no memory pages' };
  }
  const invalid = await memoryProblemsOf(createNodeFs(), root, memoryDir);
  const stalePaths = await mapLimit(
    files,
    GIT_DIFF_CONCURRENCY,
    async (file): Promise<string | null> => {
      const path = toPosixPath(relative(root, file));
      const { paths, verifiedAt } = parseMemoryPage(
        path,
        readFileSync(file, 'utf8'),
      );
      if (!verifiedAt || !COMMIT_ID.test(verifiedAt) || paths.length === 0) {
        return null;
      }
      const diff = await deps.process.run(
        'git',
        ['diff', '--stat', `${verifiedAt}..HEAD`, '--', ...paths],
        root,
      );
      return diff.exitCode === 0 && diff.stdout.trim().length > 0 ? path : null;
    },
  );
  const stale = stalePaths.filter((path): path is string => path !== null);
  const problems = [
    ...invalid,
    ...(stale.length > 0
      ? [
          `paths changed since verifiedAt: ${stale.join(', ')} (run \`genba memory consolidate\`)`,
        ]
      : []),
  ];
  return {
    level: invalid.length > 0 ? 'fail' : stale.length > 0 ? 'warn' : 'ok',
    name: 'memory',
    detail: [`${files.length} pages`, ...problems].join('; '),
  };
};
