import type { OrderStatus } from '@repo/contracts/enums';
import { EXIT } from '#domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { manifestOf, repoRootOf } from '../context.ts';
import { requireDaemon } from '../daemon-link.ts';
import { mapLimit } from '../services/concurrency.ts';
import { allOrders } from '../services/factory-queries.ts';
import { clearClosedPrIssue } from '../services/issue-labels.ts';

const PR_STATUS_CONCURRENCY = 4;

export type SyncOptions = { json: boolean };

export type StackedPr = { slug: string; baseBranch: string };

export type SyncReport = {
  updated: { slug: string; status: OrderStatus }[];
  open: string[];
  stacked: StackedPr[];
  skipped: string[];
};

const emitReport = (
  deps: CliDeps,
  report: SyncReport,
  baseBranch: string,
  json: boolean,
): void => {
  if (json) {
    deps.out(JSON.stringify(report, null, 2));
    return;
  }
  const countOf = (status: OrderStatus): number =>
    report.updated.filter((item) => item.status === status).length;
  const stackedSummary =
    report.stacked.length > 0 ? `, ${report.stacked.length} stacked` : '';
  const lines = [
    `synced: ${countOf('merged')} merged, ${countOf('closed')} closed, ${report.open.length} open${stackedSummary}`,
    ...report.updated.map(({ slug, status }) => `${slug}: ${status}`),
    ...report.stacked.map(
      ({ slug, baseBranch: target }) =>
        `${slug}: merged into ${target} (not ${baseBranch})`,
    ),
    ...(report.skipped.length > 0
      ? [`skipped, no longer delivered: ${report.skipped.join(', ')}`]
      : []),
  ];
  deps.out(lines.join('\n'));
};

export const runSync = async (
  deps: CliDeps,
  options: SyncOptions,
): Promise<number> => {
  const { api } = await requireDaemon(deps);
  const root = await repoRootOf(deps);
  const manifest = await manifestOf(deps, root);
  const baseBranch = manifest.git.baseBranch;
  const forge = deps.forgeOf(manifest);
  const delivered = (await allOrders(api)).flatMap((order) => {
    if (order.status !== 'delivered') return [];
    const prNumber =
      order.artifactJson?.kind === 'pr'
        ? (order.artifactJson.number ?? order.prNumber)
        : order.prNumber;
    return prNumber !== null
      ? [
          {
            slug: order.slug,
            prNumber,
            issueNumber: order.issueNumber,
            planId: order.planId,
          },
        ]
      : [];
  });
  const bySlug = new Map(delivered.map((order) => [order.slug, order]));
  const infos = await mapLimit(
    delivered,
    PR_STATUS_CONCURRENCY,
    async (order) => ({
      slug: order.slug,
      info: await forge.getPrInfo(root, order.prNumber),
    }),
  );
  const open: string[] = [];
  const stacked: StackedPr[] = [];
  const updates: { slug: string; outcome: 'merged' | 'closed' }[] = [];
  for (const { slug, info } of infos) {
    if (info.state === 'open') {
      open.push(slug);
    } else if (info.state === 'merged' && info.baseBranch !== baseBranch) {
      stacked.push({ slug, baseBranch: info.baseBranch });
    } else {
      updates.push({ slug, outcome: info.state });
    }
  }
  const result = await api.orders.syncPrs({ updates });
  for (const item of result.updated) {
    if (item.status !== 'closed') continue;
    const order = bySlug.get(item.slug);
    if (order === undefined || order.issueNumber === null) continue;
    await clearClosedPrIssue({
      cwd: root,
      issueNumber: order.issueNumber,
      planId: order.planId,
      forge,
      git: deps.git,
      syncStatusLabels: manifest.orders.syncStatusLabels,
      warn: deps.err,
    });
  }
  emitReport(
    deps,
    { updated: result.updated, open, stacked, skipped: result.skipped },
    baseBranch,
    options.json,
  );
  return EXIT.ok;
};
