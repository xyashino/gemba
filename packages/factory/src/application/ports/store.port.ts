import type { StatsBody } from '@repo/contracts/factory.contract';
import type { Incident } from '@repo/contracts/incidents.contract';
import type { Job } from '@repo/contracts/jobs.contract';
import type {
  Evidence,
  OrderStep,
  WorkOrder,
} from '@repo/contracts/orders.contract';
import type { FactoryEvent } from '../core/context.ts';

export type StoredOrder = WorkOrder & { resetWorktree: boolean };

export type StoredStep = OrderStep & {
  feedback: string | null;
  evidence: Evidence[] | null;
};

export type StoredJob = Job & {
  summary: string | null;
  localJobId?: string | null;
};

export type StoredEvent = {
  seq: number;
  id: string;
  type: FactoryEvent['type'];
  payload: FactoryEvent;
  occurredAt: string;
};

export type NewEvent = Omit<StoredEvent, 'seq'>;

export type StatsQueryOptions = {
  line?: string;
  since?: string;
  sinceIso?: string | null;
};

export type StorePort = {
  transaction<T>(work: () => Promise<T>): Promise<T>;
  listOrders(): Promise<StoredOrder[]>;
  findOrder(key: string): Promise<StoredOrder | undefined>;
  insertOrder(order: StoredOrder, steps: readonly StoredStep[]): Promise<void>;
  updateOrder(id: string, patch: Partial<StoredOrder>): Promise<void>;
  claimNextJob(machineId?: string | null): Promise<StoredOrder | undefined>;
  stepsOf(orderId: string): Promise<StoredStep[]>;
  listSteps(): Promise<StoredStep[]>;
  insertStep(step: StoredStep): Promise<void>;
  updateStep(id: string, patch: Partial<StoredStep>): Promise<void>;
  jobsOf(orderId: string): Promise<StoredJob[]>;
  listJobs(): Promise<StoredJob[]>;
  activeJobs(): Promise<StoredJob[]>;
  findJob(id: string): Promise<StoredJob | undefined>;
  insertJob(job: StoredJob): Promise<void>;
  updateJob(id: string, patch: Partial<StoredJob>): Promise<void>;
  listIncidents(): Promise<Incident[]>;
  findIncident(id: string): Promise<Incident | undefined>;
  openIncidentOf(orderId: string): Promise<Incident | undefined>;
  insertIncident(incident: Incident): Promise<void>;
  updateIncident(id: string, patch: Partial<Incident>): Promise<void>;
  appendEvent(event: NewEvent): Promise<StoredEvent>;
  latestEventSeq(): Promise<number>;
  eventsSince(sinceSeq: number, limit?: number): Promise<StoredEvent[]>;
  getStats(options?: StatsQueryOptions): Promise<StatsBody>;
  close(): Promise<void>;
};
