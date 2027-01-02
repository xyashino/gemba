import { describe, expect, it } from 'vitest';
import {
  isCellId,
  isManagedCellId,
  isOnceCellId,
  logsCommandOf,
  newCellId,
  onceIdOf,
  workspaceLabelOf,
} from '../cells.ts';

describe('random cell ids', () => {
  it('generates unique 8-char hex cell ids', () => {
    const first = newCellId();
    const second = newCellId();
    expect(first).toMatch(/^cell_[0-9a-f]{8}$/);
    expect(second).toMatch(/^cell_[0-9a-f]{8}$/);
    expect(first).not.toBe(second);
    expect(isManagedCellId(first)).toBe(true);
    expect(isCellId(first)).toBe(true);
  });

  it('accepts once-<hex> ids as cell ids but not managed cell ids', () => {
    const onceId = onceIdOf('a1b2c3d4');
    expect(isOnceCellId(onceId)).toBe(true);
    expect(isManagedCellId(onceId)).toBe(false);
    expect(isCellId(onceId)).toBe(true);
  });

  it('rejects legacy numeric and hyphen cell ids', () => {
    expect(isManagedCellId('cell_1')).toBe(false);
    expect(isCellId('cell_1')).toBe(false);
    expect(isManagedCellId('cell-1')).toBe(false);
    expect(isCellId('cell-1')).toBe(false);
  });

  it('builds workspace label ending with random cell id', () => {
    const cellId = newCellId();
    expect(workspaceLabelOf('proj', '/tmp/proj', cellId)).toMatch(
      new RegExp(`^genba:proj-[0-9a-f]{6}:${cellId}$`),
    );
  });
});

describe('logsCommandOf', () => {
  it('builds watch --full --clear command for a cell', () => {
    expect(logsCommandOf(['/usr/local/bin/genba'], 'cell_a1b2c3d4')).toBe(
      '/usr/local/bin/genba watch --full --clear --cell cell_a1b2c3d4',
    );
  });

  it('quotes arguments containing spaces', () => {
    expect(logsCommandOf(['/tmp/my genba'], 'cell_01020304')).toBe(
      "'/tmp/my genba' watch --full --clear --cell cell_01020304",
    );
  });
});
