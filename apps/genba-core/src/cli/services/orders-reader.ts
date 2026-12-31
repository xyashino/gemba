import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { parseOrderMarkdown } from '@repo/line/order';
import type { ParsedOrder } from '@repo/line/order';
import { ORDERS_DIR } from '@repo/line/runtime-paths';
import type { CliDeps } from '../context.ts';
import { CliError, manifestOf, repoRootOf } from '../context.ts';
import { listSorted } from '../fs.ts';

export type OrderFileEntry = {
  file: string;
  order: ParsedOrder;
};

const filesOf = (deps: CliDeps, path: string): string[] => {
  const full = resolve(deps.cwd, path);
  if (!existsSync(full)) {
    throw new CliError(`no such file or directory: ${path}`);
  }
  if (!statSync(full).isDirectory()) return [full];
  return listOrderFiles(full);
};

export const listOrderFiles = (folder: string): string[] => {
  if (!existsSync(folder)) return [];
  let names: string[];
  try {
    if (!statSync(folder).isDirectory()) return [];
    names = listSorted(folder);
  } catch {
    return [];
  }
  return names
    .filter((name) => !name.startsWith('.'))
    .map((name) => join(folder, name))
    .filter(
      (entry) =>
        extname(entry) === '.md' &&
        existsSync(entry) &&
        statSync(entry).isFile(),
    );
};

export const ordersFolderOf = async (deps: CliDeps): Promise<string> => {
  const folder = join(await repoRootOf(deps), ORDERS_DIR);
  if (!existsSync(folder)) {
    throw new CliError(`orders folder is missing or not a folder: ${folder}`);
  }
  try {
    listSorted(folder);
  } catch {
    throw new CliError(`orders folder is missing or not a folder: ${folder}`);
  }
  return folder;
};

export const readOrderEntries = async (
  deps: CliDeps,
  paths: readonly string[],
): Promise<OrderFileEntry[]> => {
  const manifest = await manifestOf(deps, await repoRootOf(deps));
  const files = paths.flatMap((path) => filesOf(deps, path));
  if (files.length === 0) {
    throw new CliError(`no order files found in ${paths.join(', ')}`);
  }
  return files.map((file) => {
    try {
      return {
        file,
        order: parseOrderMarkdown(
          basename(file, extname(file)),
          readFileSync(file, 'utf8'),
          manifest.defaults.line,
        ),
      };
    } catch (error) {
      throw new CliError(
        `invalid order ${file}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  });
};

export const readOrders = async (
  deps: CliDeps,
  paths: readonly string[],
): Promise<ParsedOrder[]> =>
  (await readOrderEntries(deps, paths)).map(({ order }) => order);
