import { parseReply } from '@repo/contract-kit/reply';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { factoryEventSchema, sseEventFrameSchema } from '../events.contract.ts';
import type { FactoryEvent, SseEventFrame } from '../events.contract.ts';
import { snapshotContract, statsContract } from '../factory.contract.ts';
import type { SnapshotReply, StatsBody } from '../factory.contract.ts';
import {
  incidentSchema,
  resolveIncidentContract,
} from '../incidents.contract.ts';
import {
  completeJobContract,
  getOrderContract,
  jobSchema,
} from '../jobs.contract.ts';
import {
  operatorDoneContract,
  operatorRequestSchema,
} from '../operator.contract.ts';
import {
  importOrdersContract,
  listOrdersContract,
  orderArtifactSchema,
  orderInputJsonSchema,
  workOrderSchema,
} from '../orders.contract.ts';
import type {
  OrderArtifact,
  OrderInputJson,
  WorkOrder,
} from '../orders.contract.ts';
import {
  PROJECT_ADAPTERS,
  createProjectContract,
  createProjectInputSchema,
  deleteProjectContract,
  getProjectContract,
  listProjectsOutputSchema,
  projectSchema,
} from '../projects.contract.ts';
import type {
  CreateProjectInput,
  ListProjectsOutput,
  Project,
  ProjectAdapter,
} from '../projects.contract.ts';

const SAMPLE_ORDER = {
  id: 'ord-1',
  slug: 'add-login',
  title: 'Add login flow',
  body: 'Implement OAuth login',
  line: 'standard',
  type: null,
  priority: 'high' as const,
  status: 'delivered' as const,
  parentSlug: null,
  planId: 'plan-1',
  prUrl: 'https://github.com/org/repo/pull/12',
  prNumber: 12,
  prOutcome: 'merged' as const,
  createdAt: '2026-11-27T10:00:00Z',
  updatedAt: '2026-11-27T11:00:00Z',
  startedAt: '2026-11-27T10:05:00Z',
  deliveredAt: '2026-11-27T10:40:00Z',
  mergedAt: '2026-11-27T11:00:00Z',
};

describe('Unified wire contracts', () => {
  it('validates work orders, import payloads, and typed replies', () => {
    const parsed = workOrderSchema.parse(SAMPLE_ORDER);
    expect(parsed.prOutcome).toBe('merged');
    expectTypeOf(parsed).toEqualTypeOf<WorkOrder>();

    const imported = importOrdersContract.in.body.parse({
      orders: [
        {
          slug: 'fix-bug',
          title: 'Fix null crash',
          body: 'Handle empty input',
          line: 'fast',
        },
      ],
    });
    expect(imported.orders[0]?.priority).toBe('medium');
    expect(imported.orders[0]?.type).toBeNull();

    const typed = importOrdersContract.in.body.parse({
      orders: [
        {
          slug: 'add-flag',
          title: 'Add flag',
          body: 'Add feature flag',
          line: 'fast',
          type: 'feat',
        },
      ],
    });
    expect(typed.orders[0]?.type).toBe('feat');

    expect(
      importOrdersContract.in.body.safeParse({
        orders: [
          {
            slug: 'bad-type',
            title: 'Bad type',
            body: 'Bad type',
            line: 'fast',
            type: 'feature',
          },
        ],
      }).success,
    ).toBe(false);

    const reply = parseReply(getOrderContract, 404, {
      code: 404,
      type: 'not_found',
      message: 'order missing',
    });
    expect(reply.ok).toBe(true);
  });

  it('validates jobs with runner, model, tier, and duration', () => {
    const job = jobSchema.parse({
      id: 'job-1',
      orderId: 'ord-1',
      stepId: 'step-1',
      cellId: 'cell-a1',
      stationId: 'build',
      attempt: 2,
      status: 'completed',
      runner: 'claude',
      model: 'sonnet',
      tier: 'strong',
      durationMs: 42000,
      startedAt: '2026-11-27T10:05:00Z',
      finishedAt: '2026-11-27T10:05:42Z',
    });
    expect(job.tier).toBe('strong');
    expect(
      completeJobContract.in.body.safeParse({
        cellId: 'cell-a1',
        durationMs: 1000,
        outcome: { kind: 'passed' },
      }).success,
    ).toBe(true);
  });

  it('validates incidents with forge links and diagnosis', () => {
    const incident = incidentSchema.parse({
      id: 'inc-1',
      orderId: 'ord-1',
      stepId: 'step-1',
      reason: 'step_retries_exhausted',
      triageOwner: 'supervisor',
      summary: 'Build failed after 3 attempts',
      diagnosis: 'Retried build 3 times on flaky test',
      issueUrl: 'https://github.com/org/repo/issues/99',
      draftPrUrl: 'https://github.com/org/repo/pull/100',
      resolution: null,
      createdAt: '2026-11-27T10:30:00Z',
      resolvedAt: null,
    });
    expect(incident.reason).toBe('step_retries_exhausted');
    expect(
      resolveIncidentContract.in.body.safeParse({
        resolution: 'retry_step',
      }).success,
    ).toBe(true);
  });

  it('validates operator guard violations', () => {
    const guardReply = parseReply(operatorDoneContract, 422, {
      code: 422,
      type: 'guard_failed',
      violations: ['missing required heading: Checks'],
    });
    expect(guardReply.ok).toBe(true);
  });
});

describe('operator request', () => {
  it('accepts a verb with its contract body', () => {
    const request = operatorRequestSchema.parse({
      verb: 'incident',
      resolution: 'escalate',
      diagnosis: 'env broken',
    });

    expect(request.verb).toBe('incident');
  });

  it('rejects an unknown verb, a missing verdict, and empty feedback', () => {
    for (const request of [
      { verb: 'x' },
      { verb: 'verdict' },
      { verb: 'verdict', verdict: 'fail', feedback: '' },
    ]) {
      expect(operatorRequestSchema.safeParse(request).success).toBe(false);
    }
  });

  it('lets the Cell fill verdict feedback and incident diagnosis', () => {
    for (const request of [
      { verb: 'verdict', verdict: 'pass' },
      { verb: 'incident', resolution: 'escalate' },
    ]) {
      expect(operatorRequestSchema.safeParse(request).success).toBe(true);
    }
  });

  it('accepts optional session metadata on every operator verb', () => {
    const session = { id: 'conv-123', appDataDir: '/tmp/agy' };
    for (const request of [
      { verb: 'done', session },
      { verb: 'verdict', verdict: 'pass', session },
      { verb: 'block', reason: 'stuck', session },
      { verb: 'incident', resolution: 'escalate', session },
      { verb: 'context', session: { id: 'conv-123' } },
      { verb: 'read', session },
    ]) {
      expect(operatorRequestSchema.safeParse(request).success).toBe(true);
    }
  });

  it('rejects empty session id or appDataDir', () => {
    for (const session of [
      { id: '' },
      { id: 'conv-123', appDataDir: '' },
      {},
    ]) {
      expect(
        operatorRequestSchema.safeParse({ verb: 'done', session }).success,
      ).toBe(false);
    }
  });
});

describe('listOrdersContract', () => {
  it('accepts optional since and until query filters and rejects empty strings', () => {
    expect(listOrdersContract.in.query.parse({})).toMatchObject({
      limit: 20,
    });
    expect(
      listOrdersContract.in.query.parse({
        since: '7d',
        until: '2026-12-27T00:00:00Z',
      }),
    ).toMatchObject({
      since: '7d',
      until: '2026-12-27T00:00:00Z',
    });
    expect(listOrdersContract.in.query.safeParse({ since: '' }).success).toBe(
      false,
    );
    expect(listOrdersContract.in.query.safeParse({ until: '' }).success).toBe(
      false,
    );
  });
});

describe('stats contract', () => {
  it('validates optional line and since filters and typed stats replies', () => {
    const query = statsContract.in.query.parse({ line: 'fast', since: '7d' });
    expect(query).toEqual({ line: 'fast', since: '7d' });
    expect(statsContract.in.query.parse({})).toEqual({});

    const payload: StatsBody = {
      filters: {
        projectId: null,
        line: 'fast',
        since: '7d',
        sinceIso: '2026-12-13T10:00:00.000Z',
      },
      totals: {
        orders: 1,
        ordersByStatus: {
          queued: 0,
          running: 0,
          blocked: 0,
          delivered: 1,
          merged: 0,
          closed: 0,
          cancelled: 0,
        },
        jobs: 2,
        passedJobs: 1,
        failedJobs: 1,
        envErrorJobs: 0,
        retries: 1,
        flakyChecks: 0,
        durationMs: 12000,
        costUsd: 0.42,
        usage: {
          inputTokens: 100,
          outputTokens: 50,
          cacheReadTokens: 20,
          cacheWriteTokens: 5,
        },
        missingCostJobs: 1,
        missingUsageJobs: 1,
      },
      byLine: [
        {
          line: 'fast',
          orders: 1,
          delivered: 1,
          merged: 0,
          closed: 0,
          blocked: 0,
          jobs: 2,
          passedJobs: 1,
          failedJobs: 1,
          envErrorJobs: 0,
          passRate: 0.5,
          retries: 1,
          flakyChecks: 0,
          durationMs: 12000,
          costUsd: 0.42,
          usage: {
            inputTokens: 100,
            outputTokens: 50,
            cacheReadTokens: 20,
            cacheWriteTokens: 5,
          },
          missingCostJobs: 1,
          missingUsageJobs: 1,
        },
      ],
      byRunnerModel: [
        {
          runner: 'claude',
          model: 'sonnet',
          jobs: 2,
          failures: 1,
          envErrorJobs: 0,
          durationMs: 12000,
          costUsd: 0.42,
          usage: {
            inputTokens: 100,
            outputTokens: 50,
            cacheReadTokens: 20,
            cacheWriteTokens: 5,
          },
          missingCostJobs: 1,
          missingUsageJobs: 1,
        },
      ],
      topOrders: [
        {
          slug: 'add-login',
          title: 'Add login',
          line: 'fast',
          status: 'delivered',
          jobs: 2,
          retries: 1,
          durationMs: 12000,
          costUsd: 0.42,
          usage: {
            inputTokens: 100,
            outputTokens: 50,
            cacheReadTokens: 20,
            cacheWriteTokens: 5,
          },
        },
      ],
    };

    const reply = parseReply(statsContract, 200, { code: 200, ...payload });
    expect(reply.ok).toBe(true);
    expectTypeOf(payload.totals.costUsd).toEqualTypeOf<number>();

    const invalid = parseReply(statsContract, 400, {
      code: 400,
      type: 'invalid',
      message: 'bad since',
    });
    expect(invalid.ok).toBe(true);
  });
});

describe('events contract', () => {
  it('validates all factory event types and optional factoryId', () => {
    const types = [
      'order',
      'job_started',
      'job_finished',
      'job_requeued',
      'incident',
      'cells',
      'agent',
    ] as const;

    for (const type of types) {
      const event = factoryEventSchema.parse({
        type,
        at: '2026-12-29T10:00:00.000Z',
        factoryId: 'factory-1',
        order: 'add-login',
        station: 'build',
        status: 'running',
        detail: 'attempt 1',
      });
      expect(event.type).toBe(type);
      expect(event.factoryId).toBe('factory-1');
      expectTypeOf(event).toEqualTypeOf<FactoryEvent>();
    }

    const minimal = factoryEventSchema.parse({
      type: 'cells',
      at: '2026-12-29T10:00:00.000Z',
    });
    expect(minimal.factoryId).toBeUndefined();
    expect(
      factoryEventSchema.safeParse({
        type: 'unknown_event',
        at: '2026-12-29T10:00:00.000Z',
      }).success,
    ).toBe(false);
    expect(
      factoryEventSchema.safeParse({
        type: 'order',
        at: '',
      }).success,
    ).toBe(false);
  });

  it('validates SSE event frames with optional non-negative seq', () => {
    const frame = sseEventFrameSchema.parse({
      seq: 42,
      data: { type: 'order', at: '2026-12-29T10:00:00.000Z', order: 'a' },
    });
    expect(frame.seq).toBe(42);
    expectTypeOf(frame).toEqualTypeOf<SseEventFrame>();

    expect(
      sseEventFrameSchema.parse({
        data: { type: 'cells', at: '2026-12-29T10:00:00.000Z' },
      }).seq,
    ).toBeUndefined();

    expect(
      sseEventFrameSchema.safeParse({
        seq: -1,
        data: { type: 'cells', at: '2026-12-29T10:00:00.000Z' },
      }).success,
    ).toBe(false);
  });
});

describe('snapshot contract', () => {
  it('parses sinceSeq query values and rejects invalid input', () => {
    expect(snapshotContract.in.query.parse({})).toEqual({});
    expect(snapshotContract.in.query.parse({ sinceSeq: '7' })).toEqual({
      sinceSeq: 7,
    });
    expect(
      snapshotContract.in.query.parse({
        sinceSeq: 0,
        statsSince: '24h',
        activityLimit: '25',
      }),
    ).toEqual({
      sinceSeq: 0,
      statsSince: '24h',
      activityLimit: 25,
    });

    for (const invalid of [
      { sinceSeq: '' },
      { sinceSeq: '-1' },
      { sinceSeq: '1.5' },
      { sinceSeq: 'abc' },
      { statsSince: '' },
      { activityLimit: '0' },
      { activityLimit: '501' },
      { activityLimit: 'abc' },
    ]) {
      expect(snapshotContract.in.query.safeParse(invalid).success).toBe(false);
    }
  });

  it('validates unchanged and full discriminated snapshot replies', () => {
    const unchanged: SnapshotReply = snapshotContract.out[200].parse({
      code: 200,
      unchanged: true,
      seq: 5,
      factoryId: 'factory-a',
    });
    expect(unchanged.unchanged).toBe(true);
    expect(unchanged.seq).toBe(5);

    const full: SnapshotReply = snapshotContract.out[200].parse({
      code: 200,
      unchanged: false,
      seq: 6,
      health: {
        host: 'test-host',
        projectsCount: 1,
        pid: 123,
        eventSeq: 6,
        desired: 1,
        crashLoop: false,
        cells: [],
      },
      orders: [{ ...SAMPLE_ORDER, waitingOn: null }],
      incidents: [],
      activity: [
        {
          type: 'order',
          at: '2026-12-29T10:00:00.000Z',
          order: 'add-login',
          status: 'delivered',
        },
      ],
      stats: {
        filters: { line: null, since: null, sinceIso: null },
        totals: {
          orders: 1,
          ordersByStatus: {
            queued: 0,
            running: 0,
            blocked: 0,
            delivered: 1,
            merged: 0,
            closed: 0,
            cancelled: 0,
          },
          jobs: 0,
          passedJobs: 0,
          failedJobs: 0,
          envErrorJobs: 0,
          retries: 0,
          flakyChecks: 0,
          durationMs: 0,
          costUsd: 0,
          usage: {
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
          },
          missingCostJobs: 0,
          missingUsageJobs: 0,
        },
        byLine: [],
        byRunnerModel: [],
        topOrders: [],
      },
    });
    expect(full.unchanged).toBe(false);
    if (!full.unchanged) {
      expect(full.orders).toHaveLength(1);
    }

    const invalid = parseReply(snapshotContract, 400, {
      code: 400,
      type: 'invalid',
      message: 'bad query',
    });
    expect(invalid.ok).toBe(true);
  });

  it('validates projects registry contract and public TypeScript types', () => {
    expect(PROJECT_ADAPTERS).toEqual(['git-forge', 'dir']);

    const input = createProjectInputSchema.parse({
      name: 'genba',
      rootPath: '/srv/genba',
    });
    expect(input.adapter).toBe('git-forge');
    expect(input.maxCells).toBe(1);
    expect(input.configJson).toBeNull();
    expectTypeOf(input).toEqualTypeOf<CreateProjectInput>();
    expectTypeOf(input.adapter).toEqualTypeOf<ProjectAdapter>();

    const project = projectSchema.parse({
      id: 'proj-1',
      name: 'genba',
      adapter: 'dir',
      rootPath: '/srv/genba',
      maxCells: 2,
      configJson: { key: 'value' },
      createdAt: '2026-12-30T10:00:00.000Z',
      updatedAt: '2026-12-30T10:00:00.000Z',
    });
    expectTypeOf(project).toEqualTypeOf<Project>();

    const listOut = listProjectsOutputSchema.parse({
      code: 200,
      items: [project],
    });
    expectTypeOf(listOut).toEqualTypeOf<ListProjectsOutput>();

    expect(
      createProjectContract.out[201].parse({ code: 201, project }).project.id,
    ).toBe('proj-1');
    expect(
      getProjectContract.out[404].safeParse({
        code: 404,
        type: 'not_found',
        message: 'missing',
      }).success,
    ).toBe(true);
    expect(deleteProjectContract.in.query.parse({ force: 'true' }).force).toBe(
      true,
    );
    expect(deleteProjectContract.in.query.parse({ force: 'false' }).force).toBe(
      false,
    );
  });

  it('validates generic order payloads and discriminated artifacts', () => {
    const input = orderInputJsonSchema.parse({ key: 'value', count: 2 });
    expectTypeOf(input).toEqualTypeOf<OrderInputJson>();

    const prArtifact = orderArtifactSchema.parse({
      kind: 'pr',
      url: 'https://github.com/org/repo/pull/42',
      number: 42,
      outcome: 'open',
    });
    const dirArtifact = orderArtifactSchema.parse({
      kind: 'dir',
      path: '/tmp/out',
      summary: 'done',
    });
    const customArtifact = orderArtifactSchema.parse({
      kind: 'custom',
      data: { ok: true },
    });
    expectTypeOf(prArtifact).toEqualTypeOf<OrderArtifact>();
    expect(prArtifact.kind).toBe('pr');
    expect(dirArtifact.kind).toBe('dir');
    expect(customArtifact.kind).toBe('custom');

    const order = workOrderSchema.parse({
      ...SAMPLE_ORDER,
      externalRef: 'JIRA-123',
      inputJson: input,
      artifactJson: dirArtifact,
      resetWorkspace: true,
    });
    expect(order.externalRef).toBe('JIRA-123');
    expect(order.inputJson).toEqual({ key: 'value', count: 2 });
    expect(order.artifactJson).toEqual(dirArtifact);
    expect(order.resetWorkspace).toBe(true);

    const defaulted = workOrderSchema.parse(SAMPLE_ORDER);
    expect(defaulted.externalRef).toBeNull();
    expect(defaulted.inputJson).toBeNull();
    expect(defaulted.artifactJson).toBeNull();
    expect(defaulted.resetWorkspace).toBe(false);

    const imported = importOrdersContract.in.body.parse({
      orders: [
        {
          slug: 'dir-order',
          title: 'Dir order',
          body: 'Run locally',
          line: 'fast',
          externalRef: 'ext-1',
          inputJson: { key: 'value' },
        },
      ],
    });
    expect(imported.orders[0]?.externalRef).toBe('ext-1');
    expect(imported.orders[0]?.inputJson).toEqual({ key: 'value' });
    expect(
      orderArtifactSchema.safeParse({ kind: 'unknown', url: null }).success,
    ).toBe(false);
  });
});
