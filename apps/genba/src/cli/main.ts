import {
  createForgeRouter,
  createGitAdapter,
  createRunnerCatalog,
} from '@repo/cell/probes';
import {
  ApiError,
  ApiUnreachableError,
} from '@repo/cell/ports/loopback-api.port';
import { PORT_ENV, portOf } from '@repo/line/runtime-paths';
import { selfCommand } from '@repo/os-kit/process/self';
import { createProcessAdapter } from '@repo/os-kit/process/spawn';
import { EXIT } from '../domain/exit-codes.ts';
import { USAGE, matchCommand } from './commands-registry.ts';
import type { CliDeps } from './context.ts';
import { CliError } from './context.ts';

const SHORT_SHA = 7;

const depsOf = (): CliDeps => {
  const processes = createProcessAdapter();
  const git = createGitAdapter(processes);
  return {
    cwd: process.cwd(),
    port: portOf(process.env[PORT_ENV]),
    selfCommand: selfCommand(),
    version: typeof GENBA_VERSION === 'string' ? GENBA_VERSION || null : null,
    buildCommit:
      typeof GENBA_BUILD_COMMIT === 'string'
        ? GENBA_BUILD_COMMIT || null
        : null,
    sourceDir:
      typeof GENBA_SOURCE_DIR === 'string' ? GENBA_SOURCE_DIR || null : null,
    binaryPath: process.execPath,
    git,
    process: processes,
    catalog: createRunnerCatalog(),
    forgeOf: (manifest) =>
      createForgeRouter({
        process: processes,
        git,
        config: { provider: manifest.git.provider, host: manifest.git.host },
      }),
    out: (text) => console.log(text),
    err: (text) => console.error(text),
    isTTY: Boolean(process.stdout.isTTY),
    onSignal: (signal, handler) => {
      process.on(signal, handler);
      return () => process.off(signal, handler);
    },
  };
};

const hasFlag = (
  argv: readonly string[],
  long: string,
  short: string,
): boolean => {
  for (const arg of argv) {
    if (arg === '--') return false;
    if (arg === long || arg === short) return true;
  }
  return false;
};

const versionTextOf = (deps: CliDeps): string => {
  const version = deps.version ?? 'dev';
  const commit = deps.buildCommit?.slice(0, SHORT_SHA);
  return commit ? `${version} (${commit})` : version;
};

const mapCliError = (deps: CliDeps, error: unknown): number => {
  if (
    error instanceof TypeError &&
    'code' in error &&
    (error.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' ||
      error.code === 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE')
  ) {
    deps.err(`${error.message}\n${USAGE}`);
    return EXIT.argument;
  }
  if (error instanceof ApiUnreachableError) {
    deps.err(error.message);
    return EXIT.unreachable;
  }
  if (error instanceof CliError || error instanceof ApiError) {
    deps.err(error.message);
    return EXIT.refused;
  }
  deps.err(error instanceof Error ? error.message : String(error));
  return EXIT.refused;
};

export const runCli = async (
  argv: readonly string[],
  deps: CliDeps = depsOf(),
): Promise<number> => {
  if (hasFlag(argv, '--help', '-h')) {
    deps.out(USAGE);
    return EXIT.ok;
  }
  if (hasFlag(argv, '--version', '-v')) {
    deps.out(versionTextOf(deps));
    return EXIT.ok;
  }
  const matched = matchCommand(argv);
  if (matched === null) {
    deps.err(USAGE);
    return EXIT.argument;
  }
  try {
    const result = matched.entry.run(deps, matched.rest);
    if (result === null) {
      deps.err(USAGE);
      return EXIT.argument;
    }
    return await result;
  } catch (error) {
    return mapCliError(deps, error);
  }
};
