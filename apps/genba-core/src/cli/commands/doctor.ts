import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { CONFIG_VERSION } from '@repo/line/manifest';
import type { RepoManifest } from '@repo/line/manifest';
import { MANIFEST_PATH } from '@repo/line/runtime-paths';
import { EXIT } from '#domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { manifestOf, repoRootOf } from '../context.ts';
import { findDaemon } from '../daemon-link.ts';
import {
  buildChecks,
  herdrCheck,
  templateCheck,
} from '../services/doctor-env-probes.ts';
import { lineChecks, memoryCheck } from '../services/doctor-probes.ts';
import type { DoctorCheck } from '../services/doctor-probes.ts';
import { runConfigMigrate } from './config.ts';
import { runTestPr } from './test.ts';

const SHORT_SHA = 7;
const rawConfigSchema = z
  .object({ configVersion: z.unknown().optional() })
  .passthrough();

export type DoctorOptions = {
  json: boolean;
  testPr?: boolean;
  fix?: boolean;
  dryRun?: boolean;
};

const versionCheck = (deps: CliDeps): DoctorCheck => {
  const version = deps.version ?? 'dev';
  const commit = deps.buildCommit?.slice(0, SHORT_SHA);
  return {
    level: 'ok',
    name: 'version',
    detail: commit ? `${version} (${commit})` : version,
  };
};

const rawConfigVersionOf = (root: string): number | null => {
  const path = join(root, MANIFEST_PATH);
  if (!existsSync(path)) return null;
  try {
    const parsed = rawConfigSchema.safeParse(
      JSON.parse(readFileSync(path, 'utf8')),
    );
    if (!parsed.success) return null;
    const version = parsed.data.configVersion;
    return typeof version === 'number' && Number.isInteger(version)
      ? version
      : 0;
  } catch {
    return null;
  }
};

const checksOf = async (
  deps: CliDeps,
  root: string,
): Promise<DoctorCheck[]> => {
  const rawVersion = rawConfigVersionOf(root);
  let manifest: RepoManifest;
  try {
    manifest = await manifestOf(deps, root);
  } catch (error) {
    return [
      {
        level: 'fail',
        name: 'config',
        detail: error instanceof Error ? error.message : String(error),
      },
    ];
  }
  const configCheck: DoctorCheck =
    rawVersion !== null && rawVersion < CONFIG_VERSION
      ? {
          level: 'warn',
          name: 'config',
          detail: `${manifest.project} (configVersion ${rawVersion}, latest ${CONFIG_VERSION}): run \`gc doctor --fix\``,
        }
      : {
          level: 'ok',
          name: 'config',
          detail: `${manifest.project} (configVersion ${manifest.configVersion ?? CONFIG_VERSION})`,
        };
  const origin = await deps.git.remoteUrl(root);
  const hasIdentity = await deps.git.hasAuthorIdentity(root);
  const authenticated =
    origin !== null &&
    (await deps
      .forgeOf(manifest)
      .checkAuth(root)
      .catch(() => false));
  return [
    configCheck,
    {
      level: hasIdentity ? 'ok' : 'fail',
      name: 'git identity',
      detail: hasIdentity
        ? 'configured'
        : 'missing user.name or user.email (run git config --global user.name and user.email)',
    },
    {
      level: origin === null ? 'fail' : 'ok',
      name: 'origin remote',
      detail: origin === null ? 'missing' : 'present',
    },
    {
      level: authenticated ? 'ok' : 'fail',
      name: `${manifest.git.provider} login`,
      detail: authenticated ? 'authenticated' : 'not authenticated',
    },
    ...(await lineChecks(deps, root, manifest)),
    await memoryCheck(deps, root, manifest),
    await herdrCheck(deps, root),
  ];
};

export const runDoctor = async (
  deps: CliDeps,
  { json, testPr, fix, dryRun }: DoctorOptions,
): Promise<number> => {
  if (testPr) {
    return runTestPr(deps, { json });
  }
  if (fix) {
    return runConfigMigrate(deps, { dryRun: Boolean(dryRun), json });
  }
  const root = await repoRootOf(deps);
  const checks = [
    versionCheck(deps),
    ...(await checksOf(deps, root)),
    await templateCheck(deps, root),
    ...(await buildChecks(deps, root)),
  ];
  const link = await findDaemon(deps);
  checks.push({
    level: link?.health.crashLoop ? 'fail' : 'ok',
    name: 'daemon',
    detail:
      link === null
        ? 'not running'
        : `running on ${link.health.host} (${link.health.projectsCount} projects, ${link.health.cells.length}/${link.health.desired} cells${link.health.crashLoop ? ', crash loop' : ''})`,
  });
  deps.out(
    json
      ? JSON.stringify(checks, null, 2)
      : checks
          .map(
            (check) =>
              `${check.level.padEnd(4)} ${check.name}: ${check.detail}`,
          )
          .join('\n'),
  );
  return checks.some((check) => check.level === 'fail')
    ? EXIT.refused
    : EXIT.ok;
};
