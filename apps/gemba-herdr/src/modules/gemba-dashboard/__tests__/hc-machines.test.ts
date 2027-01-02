import { describe, expect, it, vi } from 'vitest';
import type { ExecResult } from 'herdr';
import {
  listHcMachines,
  parseHcMachineList,
  toSharedMachineEntries,
} from '../integration/hc-machines.ts';

const ok = (stdout: unknown): ExecResult => ({
  code: 0,
  stdout: typeof stdout === 'string' ? stdout : JSON.stringify(stdout),
  stderr: '',
});

describe('hc machine ls adapter', () => {
  it('parses connected and unreachable machines with host, target, why, and version', () => {
    const parsed = parseHcMachineList(
      JSON.stringify({
        machines: [
          {
            name: 'genba_1',
            host: 'factory-vps',
            target: 'ubuntu@factory-vps',
            state: 'connected',
            version: '0.2.0',
          },
          {
            name: 'genba_2',
            host: 'backup-vps',
            target: 'ubuntu@backup-vps',
            state: 'unreachable',
            why: 'ssh: connect to host backup-vps: Connection timed out',
          },
          {
            name: 'genba_1',
            host: 'duplicate',
            target: 'duplicate',
            state: 'unreachable',
          },
        ],
      }),
    );

    expect(parsed).toEqual([
      {
        name: 'genba_1',
        host: 'factory-vps',
        target: 'ubuntu@factory-vps',
        state: 'connected',
        version: '0.2.0',
      },
      {
        name: 'genba_2',
        host: 'backup-vps',
        target: 'ubuntu@backup-vps',
        state: 'unreachable',
        why: 'ssh: connect to host backup-vps: Connection timed out',
      },
    ]);

    expect(toSharedMachineEntries(parsed!)).toEqual([
      {
        name: 'genba_1',
        host: 'factory-vps',
        target: 'ubuntu@factory-vps',
        state: 'connected',
        hasGemba: true,
      },
      {
        name: 'genba_2',
        host: 'backup-vps',
        target: 'ubuntu@backup-vps',
        state: 'unreachable',
        why: 'ssh: connect to host backup-vps: Connection timed out',
        hasGemba: true,
      },
    ]);
  });

  it('normalizes unknown states and returns null for malformed JSON', () => {
    expect(
      parseHcMachineList(
        JSON.stringify([{ name: 'box-a', state: 'mystery_state' }]),
      ),
    ).toEqual([
      { name: 'box-a', host: null, target: null, state: 'unreachable' },
    ]);
    expect(parseHcMachineList('not json')).toBeNull();
    expect(parseHcMachineList('{}')).toBeNull();
  });

  it('returns parsed machines on success and concise errors when hc fails or is missing', async () => {
    const execOk = vi.fn(async () =>
      ok({
        machines: [
          {
            name: 'genba_1',
            host: 'factory-vps',
            target: 'factory-vps',
            state: 'connected',
          },
        ],
      }),
    );
    const loaded = await listHcMachines(execOk);
    expect(execOk).toHaveBeenCalledWith(
      'hc',
      ['machine', 'ls', '--json'],
      5000,
    );
    expect(loaded).toEqual({
      ok: true,
      machines: [
        {
          name: 'genba_1',
          host: 'factory-vps',
          target: 'factory-vps',
          state: 'connected',
        },
      ],
    });

    const nonZero = await listHcMachines(async () => ({
      code: 1,
      stdout: '',
      stderr: 'daemon not running',
    }));
    expect(nonZero).toEqual({
      ok: false,
      error: 'daemon not running',
      machines: [],
    });

    const missing = await listHcMachines(async () => {
      throw new Error('ENOENT: hc not found');
    });
    expect(missing).toEqual({
      ok: false,
      error: 'hc unavailable: ENOENT: hc not found',
      machines: [],
    });
  });
});
