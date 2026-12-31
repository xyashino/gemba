import { describe, expect, it } from 'vitest';
import { parseLine } from '@repo/line/line';
import {
  applyResolution,
  decideAfterJob,
  initialSteps,
  nextStationId,
  rankCandidates,
  selectNextDispatch,
} from '../schedule.ts';
import type { DecisionInput, ScheduledStep } from '../schedule.ts';

import { STANDARD_LINE } from '../../../test/support/standard-line.ts';

const line = parseLine(STANDARD_LINE);

const stepsWith = (
  changes: Record<string, Partial<ScheduledStep>>,
): ScheduledStep[] =>
  initialSteps(line).map((step) => ({ ...step, ...changes[step.stationId] }));

const decide = (input: Partial<DecisionInput>) =>
  decideAfterJob({
    line,
    steps: initialSteps(line),
    stationId: 'build',
    outcome: { kind: 'passed' },
    incidentStationId: null,
    mechanicRuns: 0,
    ...input,
  });

const gateExhausted = (mechanicRuns: number) =>
  decide({
    steps: stepsWith({
      build: { status: 'passed', attemptsUsed: 3 },
      'quality-gate': { status: 'running', attemptsUsed: 3 },
    }),
    stationId: 'quality-gate',
    outcome: { kind: 'failed', feedback: 'tests red' },
    mechanicRuns,
  });

describe('order scheduling', () => {
  it('runs the stations in line order and delivers last', () => {
    const steps = stepsWith({
      build: { status: 'passed' },
      'quality-gate': { status: 'passed' },
      audit: { status: 'passed' },
    });

    expect(nextStationId(line, initialSteps(line))).toBe('build');
    expect(nextStationId(line, steps)).toBe('deliver');
  });

  it('sends a failed gate back to the builder with the failure', () => {
    const decision = decide({
      steps: stepsWith({
        build: { status: 'passed', attemptsUsed: 1 },
        'quality-gate': { status: 'running', attemptsUsed: 1 },
      }),
      stationId: 'quality-gate',
      outcome: { kind: 'failed', feedback: 'tests red' },
    });

    expect(decision.steps).toEqual([
      { stationId: 'build', status: 'pending', feedback: 'tests red' },
      { stationId: 'quality-gate', status: 'pending' },
    ]);
  });

  it('calls the mechanic once retries run out, and a human the second time', () => {
    expect(gateExhausted(0).openIncident).toMatchObject({
      reason: 'step_retries_exhausted',
      triageOwner: 'mechanic',
    });
    expect(gateExhausted(1).openIncident).toMatchObject({
      triageOwner: 'supervisor',
    });
  });

  it.each(['blocked', 'env_error'] as const)(
    'escalates a %s station straight to a human',
    (kind) => {
      const outcome =
        kind === 'blocked'
          ? { kind, reason: 'need a decision' }
          : { kind, detail: 'no runner' };

      expect(decide({ outcome }).openIncident).toMatchObject({
        triageOwner: 'supervisor',
      });
    },
  );

  it('blocks the order after escalating, keeping what the forge returned', () => {
    const decision = decide({
      stationId: 'escalate',
      outcome: {
        kind: 'escalated',
        issueUrl: null,
        draftPrUrl: null,
        warning: 'gh is down',
      },
    });

    expect(decision.orderStatus).toBe('blocked');
    expect(decision.incident).toMatchObject({ warning: 'gh is down' });
  });

  it('gives a retried step exactly one more attempt', () => {
    const decision = applyResolution(
      line,
      initialSteps(line),
      'retry_step',
      'build',
      'try again',
    );

    expect(decision).toMatchObject({
      orderStatus: 'queued',
      steps: expect.arrayContaining([
        expect.objectContaining({ stationId: 'build', attemptsUsed: 1 }),
      ]),
    });
  });

  it('escalates when the mechanic asks for a station that does not exist', () => {
    const decision = decide({
      stationId: 'mechanic',
      outcome: {
        kind: 'resolved',
        resolution: 'restart_from_step',
        stationId: 'nope',
        diagnosis: 'guess',
      },
    });

    expect(decision.steps.map((step) => step.stationId)).toEqual([
      'mechanic',
      'escalate',
    ]);
  });

  it('picks running work, then priority, and holds a child until its parent ships', () => {
    const order = {
      status: 'queued' as const,
      priority: 'low' as const,
      createdAt: '1',
      parentSlug: null,
      parentStatus: null,
    };

    const ranked = rankCandidates([
      { ...order, slug: 'low' },
      { ...order, slug: 'urgent', priority: 'critical' as const },
      { ...order, slug: 'started', status: 'running' as const },
      { ...order, slug: 'child', parentSlug: 'p', parentStatus: 'queued' },
      { ...order, slug: 'blocked', status: 'blocked' as const },
    ]);

    expect(ranked.map((entry) => entry.slug)).toEqual([
      'started',
      'urgent',
      'low',
    ]);
  });

  it('enforces host maxCells cap across all projects', () => {
    const picked = selectNextDispatch({
      candidates: [
        {
          id: 'o1',
          projectId: 'proj-a',
          slug: 'a-1',
          status: 'queued',
          priority: 'high',
          createdAt: '2026-12-31T00:00:00.000Z',
          parentSlug: null,
          parentStatus: null,
        },
      ],
      projects: [
        {
          id: 'proj-a',
          maxCells: 2,
          activeJobs: 1,
          lastDispatchedAt: null,
        },
      ],
      hostMaxCells: 2,
      activeTotal: 2,
      nextStationOf: () => 'build',
    });

    expect(picked).toBeNull();
  });

  it('caps a busy project at its maxCells while letting another project run', () => {
    const picked = selectNextDispatch({
      candidates: [
        {
          id: 'a-order',
          projectId: 'proj-a',
          slug: 'a-1',
          status: 'queued',
          priority: 'critical',
          createdAt: '2026-12-31T00:00:00.000Z',
          parentSlug: null,
          parentStatus: null,
        },
        {
          id: 'b-order',
          projectId: 'proj-b',
          slug: 'b-1',
          status: 'queued',
          priority: 'low',
          createdAt: '2026-12-31T00:01:00.000Z',
          parentSlug: null,
          parentStatus: null,
        },
      ],
      projects: [
        {
          id: 'proj-a',
          maxCells: 1,
          activeJobs: 1,
          lastDispatchedAt: '2026-12-31T00:00:00.000Z',
        },
        {
          id: 'proj-b',
          maxCells: null,
          activeJobs: 0,
          lastDispatchedAt: null,
        },
      ],
      hostMaxCells: 2,
      activeTotal: 1,
      nextStationOf: () => 'build',
    });

    expect(picked).toEqual({
      projectId: 'proj-b',
      orderId: 'b-order',
      stationId: 'build',
    });
  });

  it('dispatches fairly by least-recently-dispatched project when priority ties', () => {
    const picked = selectNextDispatch({
      candidates: [
        {
          id: 'a-order',
          projectId: 'proj-a',
          slug: 'a-2',
          status: 'queued',
          priority: 'medium',
          createdAt: '2026-12-31T00:00:01.000Z',
          parentSlug: null,
          parentStatus: null,
        },
        {
          id: 'b-order',
          projectId: 'proj-b',
          slug: 'b-1',
          status: 'queued',
          priority: 'medium',
          createdAt: '2026-12-31T00:05:00.000Z',
          parentSlug: null,
          parentStatus: null,
        },
      ],
      projects: [
        {
          id: 'proj-a',
          maxCells: 2,
          activeJobs: 0,
          lastDispatchedAt: '2026-12-31T00:04:00.000Z',
        },
        {
          id: 'proj-b',
          maxCells: 2,
          activeJobs: 0,
          lastDispatchedAt: '2026-12-31T00:02:00.000Z',
        },
      ],
      hostMaxCells: 2,
      activeTotal: 0,
      nextStationOf: () => 'build',
    });

    expect(picked).toEqual({
      projectId: 'proj-b',
      orderId: 'b-order',
      stationId: 'build',
    });
  });

  it('prefers higher priority over least-recently-dispatched across projects', () => {
    const picked = selectNextDispatch({
      candidates: [
        {
          id: 'a-order',
          projectId: 'proj-a',
          slug: 'a-urgent',
          status: 'queued',
          priority: 'high',
          createdAt: '2026-12-31T00:05:00.000Z',
          parentSlug: null,
          parentStatus: null,
        },
        {
          id: 'b-order',
          projectId: 'proj-b',
          slug: 'b-normal',
          status: 'queued',
          priority: 'medium',
          createdAt: '2026-12-31T00:01:00.000Z',
          parentSlug: null,
          parentStatus: null,
        },
      ],
      projects: [
        {
          id: 'proj-a',
          maxCells: 2,
          activeJobs: 0,
          lastDispatchedAt: '2026-12-31T00:04:00.000Z',
        },
        {
          id: 'proj-b',
          maxCells: 2,
          activeJobs: 0,
          lastDispatchedAt: null,
        },
      ],
      hostMaxCells: 2,
      activeTotal: 0,
      nextStationOf: () => 'build',
    });

    expect(picked).toEqual({
      projectId: 'proj-a',
      orderId: 'a-order',
      stationId: 'build',
    });
  });
});
