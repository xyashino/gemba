import { join } from 'node:path';
import { parseDocument, stringify } from 'yaml';
import { consolidationPlanOf } from '@repo/cell/probes';
import type { ConsolidationPlan } from '@repo/cell/probes';
import { parseLine } from '@repo/line/line';
import type { LineDefinition } from '@repo/line/line';
import { DEFAULT_OPERATORS } from '@repo/line/manifest';
import type { RepoManifest } from '@repo/line/manifest';
import type { ParsedOrder } from '@repo/line/order';
import { isAssetName, linePathOf } from '@repo/line/runtime-paths';
import { BUILTIN_LINES } from '../builtin/registry.ts';
import {
  CliError,
  manifestOf,
  realpathOf,
  repoRootOf,
} from '../cli/context.ts';
import type { CliDeps } from '../cli/context.ts';
import { herdrCheck } from '../cli/services/doctor-probes.ts';
import { EXIT } from '../domain/exit-codes.ts';
import { runOrderOnce } from './main.ts';

const DEFAULT_LINE = 'memory-consolidate';

export type MemoryConsolidateOptions = {
  line?: string;
  base?: string;
  dryRun: boolean;
  noPr: boolean;
  json: boolean;
};

export type MemoryConsolidateReport = {
  dryRun: boolean;
  status: 'would-consolidate' | 'up-to-date';
  plan: ConsolidationPlan;
};

type ResolvedLine = {
  name: string;
  line: LineDefinition;
  fallbackLine?: { name: string; text: string };
};

type LineTemplate = {
  name: string;
  description: string;
  operators?: Record<string, unknown>;
  stations: {
    id: string;
    kind: string;
    operator?: string;
    inputs?: string[];
  }[];
  deliver: unknown;
};

const timestampSlugOf = (date: Date = new Date()): string => {
  const pad = (value: number): string => String(value).padStart(2, '0');
  const y = date.getUTCFullYear();
  const m = pad(date.getUTCMonth() + 1);
  const d = pad(date.getUTCDate());
  const hh = pad(date.getUTCHours());
  const mm = pad(date.getUTCMinutes());
  const ss = pad(date.getUTCSeconds());
  return `${y}${m}${d}-${hh}${mm}${ss}`;
};

const resolveConsolidateLine = (
  deps: CliDeps,
  root: string,
  manifest: RepoManifest,
  requestedName?: string,
): ResolvedLine => {
  const name = requestedName ?? DEFAULT_LINE;
  if (!isAssetName(name)) {
    throw new CliError(`--line "${name}": invalid line name`);
  }
  const existing = deps.readTextIfPresent(join(root, linePathOf(name)));
  if (existing !== undefined) {
    return { name, line: parseLine(existing, manifest.operators) };
  }
  if (name !== DEFAULT_LINE) {
    throw new CliError(`--line "${name}": ${linePathOf(name)} does not exist`);
  }
  const doc = parseDocument(
    BUILTIN_LINES['memory-consolidate'],
  ).toJS() as LineTemplate;
  if (!Object.hasOwn(manifest.operators, 'consolidator')) {
    const kaizen = Object.hasOwn(manifest.operators, 'kaizen')
      ? manifest.operators['kaizen']!
      : undefined;
    const consolidator =
      kaizen !== undefined
        ? {
            profile: 'consolidator',
            runner: kaizen.runner,
            ...(kaizen.model !== undefined ? { model: kaizen.model } : {}),
            timeout: `${Math.max(1, Math.ceil(kaizen.timeoutMs / 1000))}s`,
            permission: kaizen.permission,
          }
        : {
            ...DEFAULT_OPERATORS['consolidator']!,
            profile: 'consolidator',
          };
    doc.operators = {
      ...doc.operators,
      consolidator,
    };
  }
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
  await deps.git.fetch(root, manifest.git.baseBranch).catch(() => undefined);
  return deps.git.baseRef(root, manifest.git.baseBranch);
};

const listOrNone = (items: readonly string[]): string[] =>
  items.length > 0 ? items.map((item) => `- ${item}`) : ['- (none)'];

const orderOf = (
  plan: ConsolidationPlan,
  lineName: string,
  memoryDir: string,
): ParsedOrder => ({
  slug: `consolidate-memory-${timestampSlugOf()}`,
  title: `Consolidate repo memory (${plan.baseShortSha})`,
  type: 'docs',
  priority: 'medium',
  line: lineName,
  parentSlug: null,
  planId: null,
  status: 'queued',
  body: [
    `Consolidate \`${memoryDir}\` against \`${plan.baseRef}\` (\`${plan.baseShortSha}\`).`,
    `Set \`verifiedAt: ${plan.baseShortSha}\` on every verified \`knowledge/\` page.`,
    '',
    '## Stale knowledge pages',
    ...(plan.staleKnowledge.length > 0
      ? plan.staleKnowledge.map(
          (page) =>
            `- ${page.path} (${page.reason}${page.verifiedAt ? `, verifiedAt ${page.verifiedAt}` : ''})`,
        )
      : ['- (none)']),
    '',
    '## Unconsolidated notes',
    ...listOrNone(plan.unconsolidatedNotes),
    '',
    '## Unconsolidated decisions',
    ...listOrNone(plan.unconsolidatedDecisions),
    '',
    '## Memory problems',
    ...listOrNone(plan.problems),
  ].join('\n'),
});

const emitSummary = (
  deps: CliDeps,
  report: MemoryConsolidateReport,
  json: boolean,
): void => {
  if (json) {
    deps.out(JSON.stringify(report, null, 2));
    return;
  }
  const { status, plan } = report;
  if (status === 'up-to-date') {
    deps.out(`memory up-to-date (${plan.baseRef} ${plan.baseShortSha})`);
    return;
  }
  const lines = [
    `status: ${status}`,
    `base: ${plan.baseRef} (${plan.baseShortSha})`,
    `stale knowledge (${plan.staleKnowledge.length}):`,
    ...(plan.staleKnowledge.length > 0
      ? plan.staleKnowledge.map(
          (page) =>
            `  - ${page.path} (${page.reason}${page.verifiedAt ? `, verifiedAt ${page.verifiedAt}` : ''})`,
        )
      : ['  - (none)']),
    `unconsolidated notes (${plan.unconsolidatedNotes.length}):`,
    ...(plan.unconsolidatedNotes.length > 0
      ? plan.unconsolidatedNotes.map((note) => `  - ${note}`)
      : ['  - (none)']),
    `unconsolidated decisions (${plan.unconsolidatedDecisions.length}):`,
    ...(plan.unconsolidatedDecisions.length > 0
      ? plan.unconsolidatedDecisions.map((decision) => `  - ${decision}`)
      : ['  - (none)']),
    `problems (${plan.problems.length}):`,
    ...(plan.problems.length > 0
      ? plan.problems.map((problem) => `  - ${problem}`)
      : ['  - (none)']),
  ];
  deps.out(lines.join('\n'));
};

export const runMemoryConsolidate = async (
  deps: CliDeps,
  options: MemoryConsolidateOptions,
): Promise<number> => {
  const root = realpathOf(deps, await repoRootOf(deps));
  const manifest = await manifestOf(deps, root);
  if (!manifest.memory.enabled) {
    throw new CliError('memory is disabled in .genba/config.json');
  }
  const resolved = resolveConsolidateLine(deps, root, manifest, options.line);
  const baseRef = await resolveBaseRef(deps, root, manifest, options.base);
  const plan = await consolidationPlanOf({
    fs: deps.fs,
    process: deps.process,
    root,
    memoryDir: manifest.memory.dir,
    baseRef,
  });

  if (options.dryRun || !plan.needsConsolidation) {
    emitSummary(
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
    throw new CliError(herdr.detail);
  }

  const order = orderOf(plan, resolved.name, manifest.memory.dir);
  return runOrderOnce(deps, order, {
    deliver: !options.noPr,
    baseRef,
    skipOrderRemoval: true,
    skipMemoryAutoUpdate: true,
    fallbackLine: resolved.fallbackLine,
  });
};
