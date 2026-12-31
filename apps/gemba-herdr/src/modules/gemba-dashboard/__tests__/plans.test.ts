import { describe, expect, it } from 'vitest';
import {
  computePlanSummary,
  formatPlanImportNotice,
  formatPlanUnlockNotice,
  groupByPlan,
  isClaimedByOtherHost,
  normalizeHost,
  resolveOrderHost,
} from '../domain/plans.ts';
import type { InboxIssue, OrderItem } from '../domain/models.ts';

describe('plans domain', () => {
  it('normalizes host labels by stripping genba:host: prefix and empty values', () => {
    expect(normalizeHost('genba:host:vps-eu')).toBe('vps-eu');
    expect(normalizeHost('  local  ')).toBe('local');
    expect(normalizeHost('genba:host:   ')).toBeNull();
    expect(normalizeHost('')).toBeNull();
    expect(normalizeHost(null)).toBeNull();
    expect(normalizeHost(undefined)).toBeNull();
  });

  it('detects claims owned by a different host only when both hosts are known', () => {
    expect(isClaimedByOtherHost('vps-eu', 'local')).toBe(true);
    expect(isClaimedByOtherHost('genba:host:vps-eu', 'local')).toBe(true);
    expect(isClaimedByOtherHost('vps-eu', 'vps-eu')).toBe(false);
    expect(isClaimedByOtherHost('genba:host:vps-eu', 'vps-eu')).toBe(false);
    expect(isClaimedByOtherHost(null, 'local')).toBe(false);
    expect(isClaimedByOtherHost('vps-eu', null)).toBe(false);
  });

  it('groups items by planId with counts and ownerHost while preserving standalone items', () => {
    const items: OrderItem[] = [
      { slug: 'a-1', status: 'delivered', planId: 'plan-a', host: 'vps-eu' },
      { slug: 'solo-1', status: 'queued', planId: null },
      { slug: 'a-2', status: 'running', planId: 'plan-a' },
      { slug: 'a-3', status: 'queued', planId: 'plan-a' },
      { slug: 'a-4', status: 'blocked', planId: 'plan-a' },
      { slug: 'b-1', status: 'merged', planId: 'plan-b' },
      { slug: 'solo-2', status: 'running' },
    ];

    const grouped = groupByPlan(items);

    expect(grouped.standalone.map((i) => i.slug)).toEqual(['solo-1', 'solo-2']);
    expect(grouped.plans.map((p) => p.planId)).toEqual(['plan-a', 'plan-b']);
    expect(grouped.plans[0]).toMatchObject({
      planId: 'plan-a',
      ownerHost: 'vps-eu',
      counts: { done: 1, running: 1, queued: 1, blocked: 1, total: 4 },
    });
    expect(grouped.plans[0]?.items.map((i) => i.slug)).toEqual([
      'a-1',
      'a-2',
      'a-3',
      'a-4',
    ]);
    expect(grouped.plans[1]).toMatchObject({
      planId: 'plan-b',
      ownerHost: null,
      counts: { done: 1, running: 0, queued: 0, blocked: 0, total: 1 },
    });
  });

  it('computes accurate mixed delivered and open plan summary from full inbox list', () => {
    const allIssues: InboxIssue[] = [
      {
        issueNumber: 1,
        issueUrl: null,
        slug: 'p-1',
        state: 'known',
        planId: 'alpha',
        host: 'genba:host:vps-eu',
      },
      {
        issueNumber: 2,
        issueUrl: null,
        slug: 'p-2',
        state: 'known',
        planId: 'alpha',
        host: 'vps-eu',
      },
      {
        issueNumber: 3,
        issueUrl: null,
        slug: 'p-3',
        state: 'ready',
        planId: 'alpha',
      },
      {
        issueNumber: 4,
        issueUrl: null,
        slug: 'p-4',
        state: 'ready',
        planId: 'alpha',
      },
      {
        issueNumber: 5,
        issueUrl: null,
        slug: 'p-5',
        state: 'invalid',
        planId: 'alpha',
      },
    ];

    const summary = computePlanSummary('alpha', allIssues);

    expect(summary.ownerHost).toBe('vps-eu');
    expect(summary.counts).toEqual({
      done: 2,
      running: 0,
      queued: 2,
      blocked: 1,
      total: 5,
    });
  });

  it('resolves order host from direct field, matching inbox issue, or current host', () => {
    const inbox: InboxIssue[] = [
      {
        issueNumber: 10,
        issueUrl: null,
        slug: 'from-inbox',
        state: 'known',
        host: 'vps-us',
      },
    ];

    expect(
      resolveOrderHost(
        { slug: 'direct', status: 'running', host: 'genba:host:vps-eu' },
        inbox,
        'local',
      ),
    ).toBe('vps-eu');
    expect(
      resolveOrderHost(
        { slug: 'from-inbox', status: 'running', issueNumber: 10 },
        inbox,
        'local',
      ),
    ).toBe('vps-us');
    expect(
      resolveOrderHost({ slug: 'fallback', status: 'running' }, inbox, 'local'),
    ).toBe('local');
  });

  it('formats plan import and unlock notices with graceful fallback', () => {
    expect(
      formatPlanImportNotice(
        JSON.stringify({
          planId: 'alpha',
          host: 'vps-eu',
          imported: 2,
          updated: 1,
        }),
      ),
    ).toBe('Plan alpha on vps-eu: imported 2, updated 1');
    expect(formatPlanImportNotice('not-json')).toBe('Plan import ok');
    expect(
      formatPlanUnlockNotice(
        JSON.stringify({ planId: 'alpha', issues: [1, 2, 3] }),
      ),
    ).toBe('Unlocked alpha (3 issue(s))');
    expect(formatPlanUnlockNotice('bad')).toBe('Plan unlocked');
  });
});
