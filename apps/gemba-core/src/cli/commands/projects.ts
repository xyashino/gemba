import { realpathSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import type { Project } from '@repo/contracts/projects.contract';
import { projectAdapterSchema } from '@repo/contracts/projects.contract';
import { z } from 'zod';
import { EXIT } from '#domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { CliError } from '../context.ts';
import { daemonCommand } from '../core/command.ts';
import { requireDaemon } from '../daemon-link.ts';
import { table } from '../output.ts';

const maxCellsSchema = z
  .string()
  .regex(/^\d+$/, '--max-cells must be a positive integer')
  .transform(Number)
  .pipe(z.number().int().min(1))
  .default(1);

export type ProjectAddOptions = {
  path?: string;
  adapter?: string;
  name?: string;
  maxCells?: string;
  json: boolean;
};

export type ProjectListOptions = {
  json: boolean;
};

export type ProjectRmOptions = {
  force: boolean;
  json: boolean;
};

const formatProjectAdded = (project: Project): string =>
  `added ${project.name} (${project.id}) ${project.adapter} ${project.rootPath}`;

const formatProjectList = (items: readonly Project[]): string =>
  items.length === 0
    ? 'no projects'
    : table(
        ['ID', 'NAME', 'ADAPTER', 'MAX CELLS', 'ROOT'],
        items.map((project) => [
          project.id,
          project.name,
          project.adapter,
          String(project.maxCells),
          project.rootPath,
        ]),
      );

const formatProjectRemoved = ({ id }: { id: string }): string =>
  `removed ${id}`;

const resolveRootPath = (cwd: string, pathArg?: string): string => {
  const targetPath = resolve(cwd, pathArg ?? '.');
  try {
    return realpathSync(targetPath);
  } catch {
    throw new CliError(`path does not exist: ${targetPath}`);
  }
};

export const projectAddCommand = daemonCommand({
  prefix: ['project', 'add'],
  summary: 'register a project on the host gc server',
  args: z.tuple([z.string().optional()]),
  flags: z.object({
    adapter: projectAdapterSchema.default('git-forge'),
    name: z.string().min(1).optional(),
    'max-cells': maxCellsSchema,
  }),
  json: true,
  handler: async ({ args: [pathArg], flags }, { deps, api }) => {
    const rootPath = resolveRootPath(deps.cwd, pathArg);
    const { project } = await api.projects.create({
      name: flags.name ?? (basename(rootPath) || 'project'),
      adapter: flags.adapter,
      rootPath,
      maxCells: flags['max-cells'],
    });
    return project;
  },
  format: formatProjectAdded,
});

export const projectListCommand = daemonCommand({
  prefix: ['project', 'ls'],
  summary: 'list registered projects',
  json: true,
  handler: async (_input, { api }) => {
    const { items } = await api.projects.list();
    return items;
  },
  format: formatProjectList,
});

export const projectRmCommand = daemonCommand({
  prefix: ['project', 'rm'],
  summary: 'unregister a project',
  args: z.tuple([z.string().min(1)]),
  flags: z.object({
    force: z.boolean().default(false),
  }),
  json: true,
  handler: async ({ args: [id], flags }, { api }) => {
    const result = await api.projects.delete(
      id,
      flags.force ? { force: true } : {},
    );
    return { id, deleted: result.deleted };
  },
  format: formatProjectRemoved,
});

export const runProjectAdd = async (
  deps: CliDeps,
  options: ProjectAddOptions,
): Promise<number> => {
  const adapterParsed = projectAdapterSchema.safeParse(
    options.adapter ?? 'git-forge',
  );
  if (!adapterParsed.success) {
    throw new CliError(
      `invalid --adapter "${options.adapter}": expected git-forge|dir`,
    );
  }
  const maxCellsParsed = maxCellsSchema.safeParse(options.maxCells);
  if (!maxCellsParsed.success) {
    throw new CliError(
      `--max-cells must be a positive integer, got "${options.maxCells}"`,
    );
  }
  const ctx = { deps, ...(await requireDaemon(deps)) };
  const project = await projectAddCommand.run(
    {
      args: [options.path],
      flags: {
        adapter: adapterParsed.data,
        name: options.name,
        'max-cells': maxCellsParsed.data,
      },
    },
    ctx,
  );
  deps.out(
    options.json
      ? JSON.stringify(project, null, 2)
      : formatProjectAdded(project),
  );
  return EXIT.ok;
};

export const runProjectList = async (
  deps: CliDeps,
  options: ProjectListOptions,
): Promise<number> => {
  const ctx = { deps, ...(await requireDaemon(deps)) };
  const items = await projectListCommand.run({ args: [], flags: {} }, ctx);
  deps.out(
    options.json ? JSON.stringify(items, null, 2) : formatProjectList(items),
  );
  return EXIT.ok;
};

export const runProjectRm = async (
  deps: CliDeps,
  id: string,
  options: ProjectRmOptions,
): Promise<number> => {
  const ctx = { deps, ...(await requireDaemon(deps)) };
  const result = await projectRmCommand.run(
    { args: [id], flags: { force: options.force } },
    ctx,
  );
  deps.out(
    options.json
      ? JSON.stringify(result, null, 2)
      : formatProjectRemoved(result),
  );
  return EXIT.ok;
};
