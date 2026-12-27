import { existsSync, readFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { parseOrderMarkdown } from '@repo/line/order';
import type { ParsedOrder } from '@repo/line/order';
import { ORDERS_DIR } from '@repo/line/runtime-paths';
import type { CliDeps } from '../context.ts';
import { CliError, manifestOf, repoRootOf } from '../context.ts';
import { filesAt, listSorted } from '../fs.ts';

const filesOf = (deps: CliDeps, path: string): string[] => {
  const full = resolve(deps.cwd, path);
  if (!existsSync(full)) {
    throw new CliError(`no such file or directory: ${path}`);
  }
  const files = filesAt(full);
  if (files.length === 1 && files[0] === full) return files;
  return listSorted(full)
    .map((name) => join(full, name))
    .filter((entry) => extname(entry) === '.md' && files.includes(entry));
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

export const readOrders = async (
  deps: CliDeps,
  paths: readonly string[],
): Promise<ParsedOrder[]> => {
  const manifest = await manifestOf(deps, await repoRootOf(deps));
  const files = paths.flatMap((path) => filesOf(deps, path));
  if (files.length === 0) {
    throw new CliError(`no order files found in ${paths.join(', ')}`);
  }
  return files.map((file) => {
    try {
      return parseOrderMarkdown(
        basename(file, extname(file)),
        readFileSync(file, 'utf8'),
        manifest.defaults.line,
      );
    } catch (error) {
      throw new CliError(
        `invalid order ${file}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  });
};
