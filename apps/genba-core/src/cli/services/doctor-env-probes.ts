import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { templateProblemsOf } from '@repo/cell/domain/pr-template';
import { PR_TEMPLATE_PATH } from '@repo/line/runtime-paths';
import type { CliDeps } from '../context.ts';
import type { DoctorCheck } from './doctor-probes.ts';

const SHORT_SHA = 7;
const GENBA_ENTRY = 'apps/genba-core/src/bin.ts';
// What the binary is compiled from. Commits elsewhere do not make it stale.
const BINARY_SOURCES = [
  'bun.lock',
  ':(glob)apps/genba-core/src/**',
  ':(glob)packages/*/src/**',
  ':(exclude,glob)packages/nitpick/**',
  ':(exclude,glob)**/__tests__/**',
];
const herdrStatusSchema = z.object({
  core: z.object({ id: z.string().min(1) }).optional(),
  pid: z.number().optional(),
  keeps_running_after_logout: z.boolean().nullish(),
  logout_linger_user: z.string().nullish(),
});

export const herdrCheck = async (
  deps: CliDeps,
  root: string,
): Promise<DoctorCheck> => {
  const status = await deps.process.run(
    'hc',
    ['server', 'status', '--json'],
    root,
  );
  let running = false;
  let lingerOff = false;
  let lingerUser: string | null = null;
  if (status.exitCode === 0) {
    try {
      const parsed = herdrStatusSchema.safeParse(JSON.parse(status.stdout));
      if (parsed.success) {
        running =
          parsed.data.core !== undefined && parsed.data.pid !== undefined;
        lingerOff = parsed.data.keeps_running_after_logout === false;
        lingerUser =
          parsed.data.logout_linger_user &&
          parsed.data.logout_linger_user.length > 0
            ? parsed.data.logout_linger_user
            : null;
      }
    } catch {
      running = false;
    }
  }
  if (!running) {
    return {
      level: 'fail',
      name: 'herdr',
      detail: 'herdr-core server is not running (run `hc server start`)',
    };
  }
  if (lingerOff) {
    const user = lingerUser ?? '<user>';
    return {
      level: 'warn',
      name: 'herdr',
      detail: `server running, but stops on logout (run \`sudo loginctl enable-linger -- ${user}\`)`,
    };
  }
  return {
    level: 'ok',
    name: 'herdr',
    detail: 'server running',
  };
};

export const templateCheck = async (
  _deps: CliDeps,
  root: string,
): Promise<DoctorCheck> => {
  const path = join(root, PR_TEMPLATE_PATH);
  if (!existsSync(path)) {
    return { level: 'ok', name: 'pr template', detail: 'built-in default' };
  }
  const problems = templateProblemsOf(readFileSync(path, 'utf8'));
  return problems.length === 0
    ? { level: 'ok', name: 'pr template', detail: 'valid' }
    : { level: 'fail', name: 'pr template', detail: problems.join('; ') };
};

export const buildChecks = async (
  deps: CliDeps,
  root: string,
): Promise<DoctorCheck[]> => {
  const { buildCommit } = deps;
  if (buildCommit === null || !existsSync(join(root, GENBA_ENTRY))) {
    return [];
  }
  const { exitCode } = await deps.process.run(
    'git',
    ['diff', '--quiet', buildCommit, 'HEAD', '--', ...BINARY_SOURCES],
    root,
  );
  const built = `built from ${buildCommit.slice(0, SHORT_SHA)}`;
  const rebuild =
    'run `bun run build` and `node scripts/install.mjs`, then restart the daemon';
  return [
    {
      level: exitCode === 0 ? 'ok' : 'warn',
      name: 'binary',
      detail:
        exitCode === 0
          ? `${built}, matches the checkout`
          : exitCode === 1
            ? `${built}, sources differ from HEAD: ${rebuild}`
            : `${built}, unknown in this checkout: ${rebuild}`,
    },
  ];
};
