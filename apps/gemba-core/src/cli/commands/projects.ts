import { realpathSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { projectAdapterSchema } from '@repo/contracts/projects.contract';
import { EXIT } from '#domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { CliError } from '../context.ts';
import { requireDaemon } from '../daemon-link.ts';
import { table } from '../output.ts';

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

const parseMaxCells = (raw: string | undefined): number => {
  if (raw === undefined) return 1;
  const parsed = Number(raw);
  if (!/^\d+$/.test(raw) || parsed < 1) {
    throw new CliError(`--max-cells must be a positive integer, got "${raw}"`);
  }
  return parsed;
};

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
  const targetPath = resolve(deps.cwd, options.path ?? '.');
  let rootPath: string;
  try {
    rootPath = realpathSync(targetPath);
  } catch {
    throw new CliError(`path does not exist: ${targetPath}`);
  }
  const maxCells = parseMaxCells(options.maxCells);
  const name = options.name ?? (basename(rootPath) || 'project');
  const { api } = await requireDaemon(deps);
  const { project } = await api.projects.create({
    name,
    adapter: adapterParsed.data,
    rootPath,
    maxCells,
  });
  deps.out(
    options.json
      ? JSON.stringify(project, null, 2)
      : `added ${project.name} (${project.id}) ${project.adapter} ${project.rootPath}`,
  );
  return EXIT.ok;
};

export const runProjectList = async (
  deps: CliDeps,
  options: ProjectListOptions,
): Promise<number> => {
  const { api } = await requireDaemon(deps);
  const { items } = await api.projects.list();
  if (options.json) {
    deps.out(JSON.stringify(items, null, 2));
    return EXIT.ok;
  }
  deps.out(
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
        ),
  );
  return EXIT.ok;
};

export const runProjectRm = async (
  deps: CliDeps,
  id: string,
  options: ProjectRmOptions,
): Promise<number> => {
  const { api } = await requireDaemon(deps);
  const result = await api.projects.delete(
    id,
    options.force ? { force: true } : {},
  );
  deps.out(
    options.json
      ? JSON.stringify({ id, deleted: result.deleted }, null, 2)
      : `removed ${id}`,
  );
  return EXIT.ok;
};
