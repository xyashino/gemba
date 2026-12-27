import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseRepoManifest } from '@repo/line/manifest';
import type { RepoManifest } from '@repo/line/manifest';
import { MANIFEST_PATH } from '@repo/line/runtime-paths';
import type { ForgePort, GitPort, RunnerCatalogPort } from '@repo/cell/probes';
import type { ProcessPort } from '@repo/os-kit/ports/process.port';

export type CliDeps = {
  cwd: string;
  port: number | null;
  selfCommand: readonly string[];
  version?: string | null;
  buildCommit: string | null;
  sourceDir: string | null;
  binaryPath: string;
  git: GitPort;
  process: ProcessPort;
  catalog: RunnerCatalogPort;
  forgeOf: (manifest: RepoManifest) => ForgePort;
  out: (text: string) => void;
  err: (text: string) => void;
  isTTY?: boolean;
  onSignal?: (signal: NodeJS.Signals, handler: () => void) => () => void;
  installBinary?: (builtPath: string, targetPath: string) => Promise<void>;
};

/** A problem the user can fix: printed without a stack trace. */
export class CliError extends Error {}

export const isTtyOf = (deps: CliDeps): boolean =>
  deps.isTTY ?? Boolean(process.stdout.isTTY);

export const onSignalOf = (
  deps: CliDeps,
  signal: NodeJS.Signals,
  handler: () => void,
): (() => void) => {
  if (deps.onSignal !== undefined) return deps.onSignal(signal, handler);
  process.on(signal, handler);
  return () => process.off(signal, handler);
};

/** The main checkout, even when the command runs inside a linked worktree. */
export const repoRootOf = async (deps: CliDeps): Promise<string> => {
  const result = await deps.process.run(
    'git',
    ['rev-parse', '--path-format=absolute', '--git-common-dir'],
    deps.cwd,
  );
  if (result.exitCode !== 0) {
    throw new CliError('not inside a git repository');
  }
  return dirname(result.stdout.trim());
};

export const manifestOf = async (
  deps: CliDeps,
  repoRoot: string,
): Promise<RepoManifest> => {
  const path = join(repoRoot, MANIFEST_PATH);
  if (!existsSync(path)) {
    throw new CliError(`${MANIFEST_PATH} is missing: run \`genba init\``);
  }
  try {
    return parseRepoManifest(JSON.parse(readFileSync(path, 'utf8')), {
      cliVersion: deps.version,
    });
  } catch (error) {
    throw new CliError(
      `${MANIFEST_PATH} is invalid: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
};
