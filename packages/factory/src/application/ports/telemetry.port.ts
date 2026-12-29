import type { Job } from '@repo/contracts/jobs.contract';

export const noopTelemetrySink: TelemetrySink = {
  onJobFinished: () => undefined,
};

export type JobFinishedTelemetryEvent = {
  jobId: string;
  orderId: string;
  orderSlug: string;
  stationId: string;
  cellId: string;
  machineId: string | null;
  status: 'completed' | 'failed';
  outcomeKind: string;
  durationMs: number;
  tokensUsed: number | null;
  costUsd: number | null;
  runner: string | null;
  model: string | null;
  tier: Job['tier'];
  finishedAt: string;
};

export type TelemetrySink = {
  onJobFinished(event: JobFinishedTelemetryEvent): void | Promise<void>;
};
