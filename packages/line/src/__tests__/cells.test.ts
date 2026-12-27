import { describe, expect, it } from 'vitest';
import {
  cellIdOf,
  isCellId,
  logsCommandOf,
  slotOf,
  workspaceLabelOf,
} from '../cells.ts';

describe('cell slot ids', () => {
  it('formats and parses underscore cell ids', () => {
    expect(cellIdOf(1)).toBe('cell_1');
    expect(slotOf('cell_1')).toBe(1);
    expect(isCellId('cell_1')).toBe(true);
  });

  it('rejects legacy hyphen cell ids', () => {
    expect(slotOf('cell-1')).toBeNull();
    expect(isCellId('cell-1')).toBe(false);
  });

  it('builds workspace label ending with underscore cell id', () => {
    expect(workspaceLabelOf('proj', '/tmp/proj', cellIdOf(1))).toMatch(
      /^genba:proj-[0-9a-f]{6}:cell_1$/,
    );
  });
});

describe('logsCommandOf', () => {
  it('builds watch --full --clear command for a cell', () => {
    expect(logsCommandOf(['/usr/local/bin/genba'], 'cell_1')).toBe(
      '/usr/local/bin/genba watch --full --clear --cell cell_1',
    );
  });

  it('quotes arguments containing spaces', () => {
    expect(logsCommandOf(['/tmp/my genba'], 'cell_2')).toBe(
      "'/tmp/my genba' watch --full --clear --cell cell_2",
    );
  });
});
