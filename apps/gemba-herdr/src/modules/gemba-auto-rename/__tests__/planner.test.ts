import { describe, expect, it, vi } from 'vitest';
import { createAutoRenameController } from '../core/controller.ts';
import { planRenames } from '../domain/planner.ts';

describe('gemba auto-rename planner and controller', () => {
  it('plans renames for unnamed gemba spaces and tabs while skipping named or non-gemba ones', () => {
    const actions = planRenames(
      [
        {
          address: 't1',
          labels: {
            genba: 'true',
            'herdr.space': 'genba:repo:cell-1',
            'herdr.tab': 'builder',
          },
        },
        {
          address: 't2',
          labels: { genba: 'false', 'herdr.space': 'ignored' },
        },
      ],
      [
        { tab: 'tab-1', terminal: 't1' },
        { tab: 'tab-2', terminal: 't2' },
      ],
      [
        {
          id: 'space-1',
          named: false,
          tabs: [{ id: 'tab-1', named: false }],
        },
        {
          id: 'space-2',
          named: false,
          tabs: [{ id: 'tab-2', named: false }],
        },
      ],
    );

    expect(actions).toEqual([
      { kind: 'tab', id: 'tab-1', name: 'builder', command: 'tab.rename' },
      {
        kind: 'space',
        id: 'space-1',
        name: 'genba:repo:cell-1',
        command: 'space.rename',
      },
    ]);
  });

  it('deduplicates successful renames and retries after transient failure', () => {
    const run = vi
      .fn()
      .mockImplementationOnce(() => {
        throw new Error('no tab yet');
      })
      .mockImplementation(() => {});
    const controller = createAutoRenameController(run);
    const terms = [
      {
        address: 't1',
        labels: { genba: 'true', genba_tab: 'logs' },
      },
    ];
    const panes = [{ tab: 'tab-1', terminal: 't1' }];
    const spaces = [
      { id: 'space-1', named: true, tabs: [{ id: 'tab-1', named: false }] },
    ];

    controller.sync(terms, panes, spaces);
    controller.sync(terms, panes, spaces);
    controller.sync(terms, panes, spaces);

    expect(run).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenLastCalledWith('tab.rename', {
      id: 'tab-1',
      name: 'logs',
    });
  });
});
