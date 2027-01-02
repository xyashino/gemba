import { join } from 'node:path';
import { parseDocument, stringify } from 'yaml';
import { z } from 'zod';
import type { PrInfo } from '@repo/cell/ports/forge.port';
import { checksOfLine, parseLine } from '@repo/line/line';
import type { LineDefinition } from '@repo/line/line';
import { DEFAULT_OPERATORS } from '@repo/line/manifest';
import type { RepoManifest } from '@repo/line/manifest';
import type { ParsedOrder } from '@repo/line/order';
import { isAssetName, linePathOf } from '@repo/line/runtime-paths';
import { BUILTIN_LINES } from '../builtin/registry.ts';
import { CliError } from '../cli/context.ts';
import type { CliDeps } from '../cli/context.ts';
import { requireDaemon } from '../cli/daemon-link.ts';
import { readTextIfPresent } from '../cli/fs.ts';
import { mapLimit } from '../cli/services/concurrency.ts';
import { allOrders } from '../cli/services/factory-queries.ts';
import { DETECTION_FILES, detectProject } from '../domain/detect-project.ts';
import type { RebaseEntry } from './rebase.ts';

const DEFAULT_LINE = 'rebase';
const NUMERIC_PR = /^\d+$/;
const PR_INFO_CONCURRENCY = 4;
const lineTemplateSchema = z
  .object({
    name: z.string(),
    description: z.string(),
    operators: z.record(z.string(), z.unknown()).optional(),
    changeover: z.unknown().optional(),
    stations: z.array(
      z
        .object({
          id: z.string(),
          kind: z.string(),
          exec: z.array(z.string()).optional(),
        })
        .passthrough(),
    ),
    deliver: z.unknown(),
  })
  .passthrough();

export type TargetPr = {
  slug?: string;
  issueNumber?: number;
  issueUrl?: string;
  info: PrInfo;
};

export type ResolvedLine = {
  name: string;
  line: LineDefinition;
  fallbackLine?: { name: string; text: string };
};

const detectVerify = (root: string): readonly string[] => {
  const files: Record<string, string | undefined> = {};
  for (const name of DETECTION_FILES) {
    files[name] = readTextIfPresent(join(root, name));
  }
  return detectProject(files).verify;
};

export const resolveRebaseLine = (
  root: string,
  manifest: RepoManifest,
  requestedName?: string,
): ResolvedLine => {
  const name = requestedName ?? DEFAULT_LINE;
  if (!isAssetName(name)) {
    throw new CliError(`--line "${name}": invalid line name`);
  }
  const existing = readTextIfPresent(join(root, linePathOf(name)));
  if (existing !== undefined) {
    return { name, line: parseLine(existing, manifest.operators) };
  }
  if (name !== DEFAULT_LINE) {
    throw new CliError(`--line "${name}": ${linePathOf(name)} does not exist`);
  }
  const defaultText = readTextIfPresent(
    join(root, linePathOf(manifest.defaults.line)),
  );
  const defaultLine =
    defaultText === undefined
      ? undefined
      : parseLine(defaultText, manifest.operators);
  const defaultChecks =
    defaultLine === undefined ? [] : checksOfLine(defaultLine);
  const verify = defaultChecks.length > 0 ? defaultChecks : detectVerify(root);

  const doc = lineTemplateSchema.parse(
    parseDocument(BUILTIN_LINES.rebase).toJS(),
  );
  for (const station of doc.stations) {
    if (station.kind === 'inspection') station.exec = [...verify];
  }
  if (!Object.hasOwn(manifest.operators, 'rebaser')) {
    const fallbackRunner = manifest.operators['builder']?.runner;
    const baseRebaser = { ...DEFAULT_OPERATORS['rebaser'] };
    if (fallbackRunner !== undefined && fallbackRunner !== baseRebaser.runner) {
      baseRebaser.runner = fallbackRunner;
      delete baseRebaser.model;
    }
    doc.operators = { ...doc.operators, rebaser: baseRebaser };
  }
  if (defaultLine?.changeover.worktree !== undefined) {
    doc.changeover = {
      worktree: {
        timeout: `${Math.ceil(defaultLine.changeover.worktree.timeoutMs / 1000)}s`,
        exec: [...defaultLine.changeover.worktree.exec],
      },
    };
  }
  const text = stringify(doc, { aliasDuplicateObjects: false });
  return {
    name,
    line: parseLine(text, manifest.operators),
    fallbackLine: { name, text },
  };
};

export const resolveTargets = async (
  deps: CliDeps,
  root: string,
  manifest: RepoManifest,
  target?: string,
): Promise<{ explicit: boolean; targets: TargetPr[] }> => {
  const forge = deps.forgeOf(manifest);
  const issueFieldsOf = (order: {
    slug: string;
    issueNumber: number | null;
    issueUrl: string | null;
  }) => ({
    slug: order.slug,
    ...(order.issueNumber === null ? {} : { issueNumber: order.issueNumber }),
    ...(order.issueUrl === null ? {} : { issueUrl: order.issueUrl }),
  });
  if (target !== undefined && NUMERIC_PR.test(target)) {
    const prNumber = Number(target);
    const info = await forge.getPrInfo(root, prNumber);
    try {
      const { api } = await requireDaemon(deps);
      const orders = await allOrders(api);
      const match = orders.find((entry) => entry.prNumber === prNumber);
      return {
        explicit: true,
        targets: [
          match === undefined ? { info } : { ...issueFieldsOf(match), info },
        ],
      };
    } catch {
      return { explicit: true, targets: [{ info }] };
    }
  }
  const { api } = await requireDaemon(deps);
  const orders = await allOrders(api);
  if (target !== undefined) {
    const order = orders.find((entry) => entry.slug === target);
    if (order === undefined) {
      throw new CliError(`order "${target}" not found`);
    }
    if (order.status !== 'delivered' || order.prNumber === null) {
      throw new CliError(
        `order "${target}" is not a delivered order with a PR`,
      );
    }
    const info = await forge.getPrInfo(root, order.prNumber);
    return { explicit: true, targets: [{ ...issueFieldsOf(order), info }] };
  }
  const delivered = orders.filter(
    (order): order is typeof order & { prNumber: number } =>
      order.status === 'delivered' && order.prNumber !== null,
  );
  const targets = await mapLimit(
    delivered,
    PR_INFO_CONCURRENCY,
    async (order) => ({
      ...issueFieldsOf(order),
      info: await forge.getPrInfo(root, order.prNumber),
    }),
  );
  return { explicit: false, targets };
};

export const dryRunEntry = (
  { slug, info }: TargetPr,
  explicit: boolean,
): RebaseEntry => {
  const base = {
    pr: info.number,
    ...(slug === undefined ? {} : { slug }),
    branch: info.headBranch,
    baseBranch: info.baseBranch,
    url: info.url,
  };
  if (info.state !== 'open') {
    return { ...base, status: 'skipped', reason: `PR is ${info.state}` };
  }
  if (info.mergeable === 'conflicting') {
    return { ...base, status: 'would-rebase', reason: 'conflicting' };
  }
  if (explicit) {
    return { ...base, status: 'would-rebase', reason: 'explicit target' };
  }
  return {
    ...base,
    status: 'skipped',
    reason:
      info.mergeable === 'mergeable' ? 'no conflicts' : 'mergeable unknown',
  };
};

export const conflictOrderOf = (
  info: PrInfo,
  lineName: string,
  conflictFiles: readonly string[],
  commitSummaries: readonly string[],
  issue?: { issueNumber?: number; issueUrl?: string },
): ParsedOrder => ({
  slug: `rebase-pr-${info.number}`,
  title: `Rebase PR #${info.number} (${info.headBranch} onto ${info.baseBranch})`,
  body: [
    `Rebase PR #${info.number} (${info.url}) from \`${info.headBranch}\` onto \`origin/${info.baseBranch}\`.`,
    '',
    '## Conflicted files',
    ...(conflictFiles.length > 0
      ? conflictFiles.map((file) => `- ${file}`)
      : ['- (none reported)']),
    '',
    '## PR commits',
    ...(commitSummaries.length > 0
      ? commitSummaries.map((line) => `- ${line}`)
      : ['- (none)']),
  ].join('\n'),
  line: lineName,
  type: null,
  priority: 'high',
  parentSlug: null,
  planId: null,
  status: 'queued',
  ...(issue?.issueNumber === undefined
    ? {}
    : { issueNumber: issue.issueNumber }),
  ...(issue?.issueUrl === undefined ? {} : { issueUrl: issue.issueUrl }),
});
