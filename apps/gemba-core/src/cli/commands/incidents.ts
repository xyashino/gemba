import { resolveIncidentContract } from '@repo/contracts/incidents.contract';
import { EXIT } from '#domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { CliError } from '../context.ts';
import { requireDaemon, resolveProjectOf } from '../daemon-link.ts';
import { table } from '../output.ts';
import { allOrders } from '../services/factory-queries.ts';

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
  await api.incidents.resolve(id, input.data);
  deps.out(`resolved ${id}: ${resolution}`);
  return EXIT.ok;
};
