import { z } from 'zod';

export const factoryEventTypeSchema = z.enum([
  'order',
  'job_started',
  'job_finished',
  'job_requeued',
  'incident',
  'cells',
  'agent',
]);

export const factoryEventSchema = z.object({
  type: factoryEventTypeSchema,
  at: z.string().min(1),
  projectId: z.string().min(1).optional(),
  factoryId: z.string().min(1).optional(),
  order: z.string().optional(),
  station: z.string().optional(),
  status: z.string().optional(),
  detail: z.string().optional(),
});

export const sseEventFrameSchema = z.object({
  seq: z.number().int().min(0).optional(),
  data: factoryEventSchema,
});

export type FactoryEventType = z.infer<typeof factoryEventTypeSchema>;
export type FactoryEvent = z.infer<typeof factoryEventSchema>;
export type SseEventFrame = z.infer<typeof sseEventFrameSchema>;
