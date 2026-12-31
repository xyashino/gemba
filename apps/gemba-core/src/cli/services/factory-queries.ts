import { getOrderContract, jobSchema } from '@repo/contracts/jobs.contract';
import { listOrdersContract } from '@repo/contracts/orders.contract';
import type { CliFactoryClient } from '@repo/factory-client/cli-client';
import { z } from 'zod';

const PAGE_SIZE = 100;

const orderDetailSchema = getOrderContract.out[200].extend({
  jobs: z.array(jobSchema.extend({ summary: z.string().nullable() })),
});

export type OrderSummary = z.infer<
  (typeof listOrdersContract.out)[200]
>['items'][number];

export type OrderDetail = z.infer<typeof orderDetailSchema>;

export type OrderFilters = {
  projectId?: string;
  since?: string;
  until?: string;
};

export const orderDetailOf = async (
  api: CliFactoryClient,
  key: string,
): Promise<OrderDetail> => {
  const detail = await api.orders.get(key);
  return {
    ...detail,
    jobs: detail.jobs.map((job) => ({
      ...job,
      summary:
        'summary' in job && typeof job.summary === 'string'
          ? job.summary
          : null,
    })),
  };
};

export const allOrders = async (
  api: CliFactoryClient,
  filters?: OrderFilters,
): Promise<OrderSummary[]> => {
  const items: OrderSummary[] = [];
  let cursor: string | null = '0';
  while (cursor !== null) {
    const page = await api.orders.list({
      projectId: filters?.projectId,
      limit: PAGE_SIZE,
      cursor,
      since: filters?.since,
      until: filters?.until,
    });
    items.push(...page.items);
    cursor = page.nextCursor;
  }
  return items;
};
