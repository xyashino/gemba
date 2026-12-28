import { describe, expect, it, vi } from 'vitest';
import { createGenbaProbeController } from '../core/genba-probe.ts';
import { genbaCellLabel, isGenbaAgent } from '../domain/genba-agents.ts';
import {
  dashboardSpaceNameFor,
  partitionMachineRows,
} from '../domain/genba-spaces.ts';
import { isLockedGenbaSpace } from '../../sheet-tabs-genba/domain/tab-policy.ts';

describe('sheet-side-genba and sheet-tabs-genba domain & probe', () => {
  it('partitions solo, genba cell, and active dashboard spaces', () => {
    const result = partitionMachineRows([
      { w: { name: 'main-dev', active: false } },
      { w: { name: 'genba:repo:cell-1', active: false } },
      { w: { name: 'genba:repo:dashboard', active: true } },
    ]);

    expect(result.soloRows.map((r) => r.w.name)).toEqual(['main-dev']);
    expect(result.genbaRows.map((r) => r.w.name)).toEqual([
      'genba:repo:cell-1',
    ]);
    expect(result.dashboardActive).toBe(true);
    expect(dashboardSpaceNameFor('genba:repo:cell-1', null)).toBe(
      'genba:repo:dashboard',
    );
    expect(dashboardSpaceNameFor(null, 'vps-1')).toBe('genba:vps-1:dashboard');
  });

  it('identifies genba agents and locked genba tab spaces', () => {
    const terms = new Map([
      ['t1', { address: 't1', labels: { genba: 'true' } }],
    ]);
    expect(isGenbaAgent({ space_name: 'genba:repo:cell-2' }, terms)).toBe(true);
    expect(isGenbaAgent({ space_name: 'other', address: 't1' }, terms)).toBe(
      true,
    );
    expect(isGenbaAgent({ space_name: 'other', address: 't2' }, terms)).toBe(
      false,
    );
    expect(genbaCellLabel('genba:repo:cell-2')).toBe('cell-2');
    expect(isLockedGenbaSpace('genba:repo:cell-2')).toBe(true);
    expect(isLockedGenbaSpace('normal-space')).toBe(false);
  });

  it('re-probes genba availability after failure until available then caches true', async () => {
    const execFn = vi
      .fn()
      .mockResolvedValueOnce({ code: 127, stdout: '', stderr: 'not found' })
      .mockResolvedValueOnce({ code: 0, stdout: '0.1.1\n', stderr: '' });
    const notify = vi.fn();
    const probe = createGenbaProbeController(execFn);

    await probe.probe(null, notify);
    expect(probe.hasGenba(null, [])).toBe(false);

    await probe.probe(null, notify);
    expect(probe.hasGenba(null, [])).toBe(true);

    await probe.probe(null, notify);
    expect(execFn).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenCalledTimes(2);
  });
});
