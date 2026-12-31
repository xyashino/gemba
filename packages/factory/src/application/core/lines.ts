import { parseLine } from '@repo/line/line';
import type { AgentDefinition, LineDefinition } from '@repo/line/line';
import { parseRepoManifest } from '@repo/line/manifest';
import {
  MANIFEST_PATH,
  isAssetName,
  linePathOf,
} from '@repo/line/runtime-paths';
import { InvalidOrderGraph } from './error-handling.ts';

export type LineLoaderOptions = {
  readHostConfig?: (path: string) => string | undefined;
  readAt?: (root: string, path: string) => string | undefined;
};

const invalid = (message: string): InvalidOrderGraph =>
  new InvalidOrderGraph(message);

const repoOperatorsOf = (
  readFile: (path: string) => string | undefined,
): Record<string, AgentDefinition> => {
  const raw = readFile(MANIFEST_PATH);
  if (raw === undefined) return {};
  try {
    return parseRepoManifest(JSON.parse(raw)).operators;
  } catch {
    return {};
  }
};

export const createLineLoader =
  (
    readRepo: (path: string) => string | undefined,
    options: LineLoaderOptions = {},
  ) =>
  (
    name: string,
    fallback?: { name: string; text: string },
    projectRoot?: string,
  ): LineDefinition => {
    if (!isAssetName(name)) throw invalid(`invalid line name "${name}"`);
    const readProject =
      projectRoot !== undefined && options.readAt !== undefined
        ? (path: string) => options.readAt!(projectRoot, path)
        : readRepo;
    const source =
      readProject(linePathOf(name)) ??
      options.readHostConfig?.(`lines/${name}.yml`) ??
      (fallback?.name === name ? fallback.text : undefined);
    if (source === undefined) {
      throw invalid(`unknown line "${name}": add ${linePathOf(name)}`);
    }
    try {
      return parseLine(source, repoOperatorsOf(readProject));
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw invalid(`invalid line "${name}": ${reason}`);
    }
  };
