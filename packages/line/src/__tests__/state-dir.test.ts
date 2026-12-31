import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hostDataDirOf, hostStateDirOf } from '../state-dir.ts';

const HOME = join('/home', 'dev');
const DATA_HOME = join('/var', 'lib', 'dev-data');
const STATE_HOME = join('/var', 'lib', 'dev-state');
const RUNTIME = join('/run', 'user', '1000');

describe('host data and state folders', () => {
  it('places state dir in XDG_STATE_HOME/gc when set to an absolute path', () => {
    const dir = hostStateDirOf({ XDG_STATE_HOME: STATE_HOME }, HOME);

    expect(dir).toBe(join(STATE_HOME, 'gc'));
  });

  it('falls back to ~/.local/state/gc without XDG_STATE_HOME', () => {
    const dir = hostStateDirOf({}, HOME);

    expect(dir).toBe(join(HOME, '.local', 'state', 'gc'));
  });

  it('ignores XDG_RUNTIME_DIR so SSH logout never orphans a running server', () => {
    const dir = hostStateDirOf({ XDG_RUNTIME_DIR: RUNTIME }, HOME);

    expect(dir).toBe(join(HOME, '.local', 'state', 'gc'));
  });

  it('ignores a relative XDG_STATE_HOME', () => {
    const dir = hostStateDirOf({ XDG_STATE_HOME: 'rel/state' }, HOME);

    expect(dir).toBe(join(HOME, '.local', 'state', 'gc'));
  });

  it('places data dir in XDG_DATA_HOME/gc when set to an absolute path', () => {
    const dir = hostDataDirOf({ XDG_DATA_HOME: DATA_HOME }, HOME);

    expect(dir).toBe(join(DATA_HOME, 'gc'));
  });

  it('falls back to ~/.local/share/gc without XDG_DATA_HOME', () => {
    const dir = hostDataDirOf({}, HOME);

    expect(dir).toBe(join(HOME, '.local', 'share', 'gc'));
  });

  it('ignores a relative XDG_DATA_HOME', () => {
    const dir = hostDataDirOf({ XDG_DATA_HOME: 'rel/data' }, HOME);

    expect(dir).toBe(join(HOME, '.local', 'share', 'gc'));
  });
});
