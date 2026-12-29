import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { parseDocument, stringify } from 'yaml';
import { createNodeFs } from '@repo/os-kit/fs/node-fs';
import { consolidationPlanOf } from '@repo/cell/probes';
import type { ConsolidationPlan } from '@repo/cell/probes';
import { parseLine } from '@repo/line/line';
import type { AgentDefinition, LineDefinition } from '@repo/line/line';
import { DEFAULT_OPERATORS } from '@repo/line/manifest';
import type { RepoManifest } from '@repo/line/manifest';
import type { ParsedOrder } from '@repo/line/order';
import { isAssetName, linePathOf } from '@repo/line/runtime-paths';
import { BUILTIN_LINES } from '../builtin/registry.ts';
import { CliError, manifestOf, repoRootOf } from '../cli/context.ts';
import type { CliDeps } from '../cli/context.ts';
import { submitAndFollowOrder } from '../cli/commands/orders.ts';
import { readTextIfPresent } from '../cli/fs.ts';
import { herdrCheck } from '../cli/services/doctor-env-probes.ts';
import { EXIT } from '../domain/exit-codes.ts';

const DEFAULT_LINE = 'memory-consolidate';

export type MemoryConsolidateOptions = {
  line?: string;
  base?: string;
  dryRun: boolean;
  noPr: boolean;
  json: boolean;
};

export type MemoryConsolidateStatus = 'would-consolidate' | 'up-to-date';

export type MemoryConsolidateReport = {
  dryRun: boolean;
  status: MemoryConsolidateStatus;
  plan: ConsolidationPlan;
};

type ResolvedConsolidateLine = {
  name: string;
  line: LineDefinition;
  fallbackLine?: { name: string; text: string };
};

const timestampSlugOf = (date: Date): string => {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return [
    date.getUTCFullYear(),
    pad(date.getUTCMonth() + 1),
    pad(date.getUTCDate()),
    '-',
    pad(date.getUTCHours()),
    pad(date.getUTCMinutes()),
    pad(date.getUTCSeconds()),
  ].join('');
};

const operatorInputOf = (agent: AgentDefinition): Record<string, unknown> => ({
  profile: agent.profile,
  runner: agent.runner,
  ...(agent.model !== undefined ? { model: agent.model } : {}),
  timeout: `${Math.ceil(agent.timeoutMs / 1000)}s`,
  permission: agent.permission,
});

const resolveConsolidatorOperator = (
  manifest: RepoManifest,
): Record<string, unknown> => {
  if (Object.hasOwn(manifest.operators, 'consolidator')) {
    return operatorInputOf(manifest.operators['consolidator']!);
  }
  if (Object.hasOwn(manifest.operators, 'kaizen')) {
    return {
      ...operatorInputOf(manifest.operators['kaizen']!),
      profile: 'consolidator',
    };
  }
  return { ...DEFAULT_OPERATORS['consolidator'] };
};

const resolveConsolidateLine = (
  root: string,
  manifest: RepoManifest,
  requestedName?: string,
): ResolvedConsolidateLine => {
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
  const doc = parseDocument(
    BUILTIN_LINES['memory-consolidate'],
  ).toJS() as Record<string, unknown>;
  const existingOperators =
    typeof doc['operators'] === 'object' && doc['operators'] !== null
      ? (doc['operators'] as Record<string, unknown>)
      : {};
  doc['operators'] = {
    ...existingOperators,
    consolidator: resolveConsolidatorOperator(manifest),
  };
  const text = stringify(doc, { aliasDuplicateObjects: false });
  return {
    name,
    line: parseLine(text, manifest.operators),
    fallbackLine: { name, text },
  };
};

const resolveBaseRef = async (
  deps: CliDeps,
  root: string,
  manifest: RepoManifest,
  requestedBase?: string,
): Promise<string> => {
  if (requestedBase !== undefined) {
    if (!(await deps.git.hasCommit(root, requestedBase))) {
      throw new CliError(
        `--base "${requestedBase}" does not resolve to a commit`,
      );
    }
    return requestedBase;
  }
  await deps.process
    .run('git', ['fetch', 'origin'], root)
    .catch(() => undefined);
  return deps.git.baseRef(root, manifest.git.baseBranch);
};

const sectionLines = (heading: string, items: readonly string[]): string[] => [
  `## ${heading}`,
  ...(items.length > 0 ? items.map((item) => `- ${item}`) : ['- (none)']),
];

const consolidationOrderOf = (
  plan: ConsolidationPlan,
  lineName: string,
  now: Date = new Date(),
): ParsedOrder => ({
  slug: `consolidate-memory-${timestampSlugOf(now)}`,
  title: 'Consolidate repo memory',
  body: [
    `Consolidate repo memory against \`${plan.baseRef}\` (base short SHA: \`${plan.baseShortSha}\`).`,
    '',
    ...sectionLines('Stale knowledge pages', plan.staleKnowledge),
    '',
    ...sectionLines('Unconsolidated notes', plan.unconsolidatedNotes),
    '',
    ...sectionLines('Unconsolidated decisions', plan.unconsolidatedDecisions),
    '',
    ...sectionLines('Memory problems', plan.problems),
  ].join('\n'),
  line: lineName,
  type: 'docs',
  priority: 'medium',
  parentSlug: null,
  planId: null,
  status: 'queued',
});

const emitReport = (
  deps: CliDeps,
  report: MemoryConsolidateReport,
  json: boolean,
): void => {
  if (json) {
    deps.out(JSON.stringify(report, null, 2));
    return;
  }
  const { plan } = report;
  if (report.status === 'up-to-date') {
    deps.out(`up-to-date (base ${plan.baseShortSha})`);
    return;
  }
  const lines = [
    `${report.status} (base ${plan.baseShortSha})`,
    `stale knowledge: ${plan.staleKnowledge.length}`,
    ...plan.staleKnowledge.map((path) => `  - ${path}`),
    `unconsolidated notes: ${plan.unconsolidatedNotes.length}`,
    ...plan.unconsolidatedNotes.map((path) => `  - ${path}`),
    `unconsolidated decisions: ${plan.unconsolidatedDecisions.length}`,
    ...plan.unconsolidatedDecisions.map((path) => `  - ${path}`),
    `problems: ${plan.problems.length}`,
    ...plan.problems.map((problem) => `  - ${problem}`),
  ];
  deps.out(lines.join('\n'));
};

export const runMemoryConsolidate = async (
  deps: CliDeps,
  options: MemoryConsolidateOptions,
): Promise<number> => {
  const root = realpathSync(await repoRootOf(deps));
  const manifest = await manifestOf(deps, root);
  if (!manifest.memory.enabled) {
    throw new CliError('memory is disabled in .genba/config.json');
  }
  const resolvedLine = resolveConsolidateLine(root, manifest, options.line);
  const baseRef = await resolveBaseRef(deps, root, manifest, options.base);
  const plan = await consolidationPlanOf({
    fs: createNodeFs(),
    process: deps.process,
    root,
    memoryDir: manifest.memory.dir,
    baseRef,
  });

  if (options.dryRun || !plan.needsConsolidation) {
    emitReport(
      deps,
      {
        dryRun: options.dryRun,
        status: plan.needsConsolidation ? 'would-consolidate' : 'up-to-date',
        plan,
      },
      options.json,
    );
    return EXIT.ok;
  }

  const herdr = await herdrCheck(deps, root);
  if (herdr.level === 'fail') {
    deps.err(herdr.detail);
    return EXIT.refused;
  }

  const order = consolidationOrderOf(plan, resolvedLine.name);
  return submitAndFollowOrder(deps, order, {
    deliver: !options.noPr,
    baseRef: options.base ?? manifest.git.baseBranch,
    skipOrderRemoval: true,
    skipMemoryAutoUpdate: true,
    ...(resolvedLine.fallbackLine !== undefined
      ? { fallbackLine: resolvedLine.fallbackLine }
      : {}),
  });
};
