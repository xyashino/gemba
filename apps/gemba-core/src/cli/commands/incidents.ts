import { resolveIncidentContract } from '@repo/contracts/incidents.contract';
import { resolveHostSlug } from '@repo/line/claim-labels';
import { EXIT } from '#domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { CliError, manifestOf, repoRootOf } from '../context.ts';
import { requireDaemon, resolveProjectOf } from '../daemon-link.ts';
import { table } from '../output.ts';
import { allOrders } from '../services/factory-queries.ts';
import {
  applyIssueLabelTransition,
  clearCancelledOrderIssue,
} from '../services/issue-labels.ts';

const REQUEUE_RESOLUTIONS = new Set<string>([
  'retry_step',
  'restart_from_step',
  'restart_from_scratch',
]);

export const runIncidentList = async (
  deps: CliDeps,
  { all, json, project }: { all: boolean; json: boolean; project?: string },
): Promise<number> => {
  const { api } = await requireDaemon(deps);
  const resolvedProject =
    project !== undefined
      ? await resolveProjectOf(deps, api, project)
      : undefined;
  const projectId = resolvedProject?.id;
  const { items } = await api.incidents.list({
    projectId,
    limit: 100,
    openOnly: !all,
  });
  if (json) {
    deps.out(JSON.stringify(items, null, 2));
    return EXIT.ok;
  }
  const slugs = new Map(
    (await allOrders(api, { projectId })).map((order) => [
      order.id,
      order.slug,
    ]),
  );
  deps.out(
    items.length === 0
      ? 'no incidents'
      : table(
          ['ID', 'ORDER', 'REASON', 'OWNER', 'ISSUE', 'DRAFT PR'],
          items.map((incident) => [
            incident.id,
            slugs.get(incident.orderId) ?? incident.orderId,
            incident.reason,
            incident.resolvedAt === null ? incident.triageOwner : 'resolved',
            incident.issueUrl ?? '',
            incident.draftPrUrl ?? '',
          ]),
        ),
  );
  return EXIT.ok;
};

export const runIncidentResolve = async (
  deps: CliDeps,
  id: string,
  resolution: string,
  { step, diagnosis }: { step?: string; diagnosis?: string },
): Promise<number> => {
  const input = resolveIncidentContract.in.body.safeParse({
    resolution,
    stepId: step,
    diagnosis,
  });
  if (!input.success) {
    throw new CliError(`unknown resolution "${resolution}"`);
  }
  const { api } = await requireDaemon(deps);
  const { incident } = await api.incidents.resolve(id, input.data);
  const shouldSync =
    input.data.resolution === 'cancel' ||
    REQUEUE_RESOLUTIONS.has(input.data.resolution);
  if (shouldSync) {
    const orders = await allOrders(api, {
      projectId: incident.projectId,
    }).catch(() => null);
    const order = orders?.find((item) => item.id === incident.orderId) ?? null;
    if (order !== null && order.issueNumber !== null) {
      const root = await repoRootOf(deps).catch(() => null);
      if (root !== null) {
        const manifest = await manifestOf(deps, root).catch(() => null);
        if (manifest !== null) {
          const forge = deps.forgeOf(manifest);
          if (input.data.resolution === 'cancel') {
            await clearCancelledOrderIssue({
              cwd: root,
              issueNumber: order.issueNumber,
              planId: order.planId,
              forge,
              git: deps.git,
              syncStatusLabels: manifest.orders.syncStatusLabels,
              warn: deps.err,
            });
          } else {
            await applyIssueLabelTransition({
              cwd: root,
              issueNumber: order.issueNumber,
              phase: 'queued',
              host: resolveHostSlug(),
              planId: order.planId,
              forge,
              syncStatusLabels: manifest.orders.syncStatusLabels,
              warn: deps.err,
            });
          }
        }
      }
    }
  }
  deps.out(`resolved ${id}: ${resolution}`);
  return EXIT.ok;
};
