import type { JobOutcome } from '@repo/contracts/jobs.contract';
import type { OrderArtifact } from '@repo/contracts/orders.contract';
import type { JobContext } from '../runtime/context.ts';
import type { StationRun } from '../runtime/station-operator.ts';
import type { PreparedWorkspace } from './workspace.port.ts';

export type DeliverySummary = {
  note?: string;
};

export type DeliveryArtifact = {
  run: StationRun;
  artifact?: OrderArtifact;
};

export type EscalationIncident = {
  id: string;
  reason: string;
  stationId: string | null;
  summary: string;
  diagnosis: string | null;
};

export type EscalationResult = {
  run: StationRun;
  outcome: Extract<JobOutcome, { kind: 'escalated' }>;
};

export type DeliveryAdapter = {
  deliver(
    job: JobContext,
    workspace: PreparedWorkspace,
    summary?: DeliverySummary,
  ): Promise<DeliveryArtifact>;
  escalate(
    job: JobContext,
    incident: EscalationIncident | null,
  ): Promise<EscalationResult>;
  syncStatus?(
    job: JobContext,
    phase: 'queued' | 'running' | 'delivered' | 'blocked',
  ): Promise<string[]>;
};
