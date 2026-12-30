import { parseArgs } from 'node:util';
import { createProcessAdapter } from '@repo/os-kit/process/spawn';
import {
  CliError,
  EXIT,
  type InstallModDeps,
  runHerdrInstallMod,
} from './install-mod.ts';

export const USAGE = `usage: genba-herdr <command>
  install-mod [--home <dir>] [--layout <name>] [--sidebar] [--dry-run] [--json]
                               install or update genba herdr-app mods (--sidebar adds grouped UI)`;

const stringOpt = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

const defaultDeps = (): InstallModDeps => ({
  cwd: process.cwd(),
  process: createProcessAdapter(),
  out: (text) => console.log(text),
  err: (text) => console.error(text),
});

export const runCli = async (
  argv: readonly string[],
  deps: InstallModDeps = defaultDeps(),
): Promise<number> => {
  if (
    argv.length === 0 ||
    argv[0] === '--help' ||
    argv[0] === '-h' ||
    argv[0] === 'help'
  ) {
    deps.out(USAGE);
    return EXIT.ok;
  }
  if (argv[0] !== 'install-mod') {
    deps.err(USAGE);
    return EXIT.argument;
  }
  let parsed: ReturnType<
    typeof parseArgs<{
      options: {
        home: { type: 'string' };
        layout: { type: 'string' };
        sidebar: { type: 'boolean'; default: false };
        'dry-run': { type: 'boolean'; default: false };
        json: { type: 'boolean'; default: false };
      };
      allowPositionals: true;
    }>
  >;
  try {
    parsed = parseArgs({
      args: argv.slice(1),
      options: {
        home: { type: 'string' },
        layout: { type: 'string' },
        sidebar: { type: 'boolean', default: false },
        'dry-run': { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
      },
      allowPositionals: true,
      strict: true,
    });
  } catch {
    deps.err(USAGE);
    return EXIT.argument;
  }
  if (parsed.positionals.length > 0) {
    deps.err(USAGE);
    return EXIT.argument;
  }
  try {
    return await runHerdrInstallMod(deps, {
      home: stringOpt(parsed.values.home),
      layout: stringOpt(parsed.values.layout),
      sidebar: Boolean(parsed.values.sidebar),
      dryRun: Boolean(parsed.values['dry-run']),
      json: Boolean(parsed.values.json),
    });
  } catch (error) {
    if (error instanceof CliError) {
      deps.err(error.message);
      return error.code;
    }
    throw error;
  }
};
