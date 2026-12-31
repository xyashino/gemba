import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { LINES_DIR } from '@repo/line/runtime-paths';

export const readTextIfPresent = (path: string): string | undefined =>
  existsSync(path) ? readFileSync(path, 'utf8') : undefined;

export const listSorted = (dir: string): string[] =>
  existsSync(dir) ? readdirSync(dir).sort() : [];

export const listLineNames = (root: string): string[] =>
  listSorted(join(root, LINES_DIR))
    .filter((file) => file.endsWith('.yml'))
    .map((file) => file.slice(0, -4));

export const filesAt = (path: string): string[] => {
  if (!existsSync(path)) return [];
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path)
    .filter((name) => !name.startsWith('.'))
    .sort()
    .flatMap((name) => filesAt(join(path, name)));
};
