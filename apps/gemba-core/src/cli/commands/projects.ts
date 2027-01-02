import { realpathSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import type { Project } from '@repo/contracts/projects.contract';
import {
  DEFAULT_PROJECT_ID,
  projectAdapterSchema,
} from '@repo/contracts/projects.contract';
import { ApiError } from '@repo/factory-client/errors';
import type { CliFactoryClient } from '@repo/factory-client/cli-client';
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

const isPlaceholderProject = (project: Project): boolean =>
  project.id === DEFAULT_PROJECT_ID &&
  project.rootPath.trim() === '__default__';

const hasRemoteUrl = (configJson: Project['configJson']): boolean =>
  typeof configJson?.remoteUrl === 'string' &&
  configJson.remoteUrl.trim().length > 0;

const withRemoteUrl = (
  configJson: Project['configJson'],
  remoteUrl: string,
): Record<string, unknown> => ({
  ...configJson,
  remoteUrl,
});

const detectRemoteUrl = async (
  deps: CliDeps,
  rootPath: string,
): Promise<string | null> => {
  try {
    const raw = await deps.git.remoteUrl(rootPath);
    const trimmed = raw?.trim() ?? '';
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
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

export const backfillProjectRemoteUrls = async (
  deps: CliDeps,
  api: CliFactoryClient,
  initialItems?: readonly Project[],
): Promise<Project[]> => {
  let items: Project[];
  try {
    items =
      initialItems !== undefined
        ? [...initialItems]
        : (await api.projects.list()).items;
  } catch {
    return [];
  }
  const updated: Project[] = [];
  for (const project of items) {
    if (
      project.adapter !== 'git-forge' ||
      isPlaceholderProject(project) ||
      hasRemoteUrl(project.configJson)
    ) {
      updated.push(project);
      continue;
    }
    const remoteUrl = await detectRemoteUrl(deps, project.rootPath);
    if (remoteUrl === null) {
      updated.push(project);
      continue;
    }
    try {
      const { project: saved } = await api.projects.update(project.id, {
        configJson: withRemoteUrl(project.configJson, remoteUrl),
      });
      updated.push(saved);
    } catch {
      updated.push(project);
    }
  }
  return updated;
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
    const remoteUrl =
      flags.adapter === 'git-forge'
        ? await detectRemoteUrl(deps, rootPath)
        : null;
    try {
      const { project } = await api.projects.create({
        name: flags.name ?? (basename(rootPath) || 'project'),
        adapter: flags.adapter,
        rootPath,
        maxCells: flags['max-cells'],
        configJson: remoteUrl === null ? null : { remoteUrl },
      });
      return project;
    } catch (error) {
      if (
        !(error instanceof ApiError) ||
        error.status !== 409 ||
        remoteUrl === null ||
        flags.adapter !== 'git-forge'
      ) {
        throw error;
      }
      const { items } = await api.projects.list();
      const existing = items.find(
        (item) =>
          item.rootPath === rootPath &&
          item.adapter === 'git-forge' &&
          !isPlaceholderProject(item),
      );
      if (existing === undefined || hasRemoteUrl(existing.configJson)) {
        throw error;
      }
      const { project } = await api.projects.update(existing.id, {
        configJson: withRemoteUrl(existing.configJson, remoteUrl),
      });
      return project;
    }
  },
  format: formatProjectAdded,
});

export const projectListCommand = daemonCommand({
  prefix: ['project', 'ls'],
  summary: 'list registered projects',
  json: true,
  handler: async (_input, { deps, api }) => {
    const { items } = await api.projects.list();
    return backfillProjectRemoteUrls(deps, api, items);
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
