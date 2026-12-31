import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

const APP_DIR = 'gc';

type Env = Readonly<Record<string, string | undefined>>;

const xdgDirOf = (
  env: Env,
  home: string,
  envKey: 'XDG_DATA_HOME' | 'XDG_STATE_HOME' | 'XDG_CONFIG_HOME',
  fallbackSegments: readonly string[],
): string => {
  const value = env[envKey];
  return value !== undefined && isAbsolute(value)
    ? value
    : join(home, ...fallbackSegments);
};

export const hostDataDirOf = (
  env: Env = process.env,
  home: string = homedir(),
): string =>
  join(xdgDirOf(env, home, 'XDG_DATA_HOME', ['.local', 'share']), APP_DIR);

export const hostStateDirOf = (
  env: Env = process.env,
  home: string = homedir(),
): string =>
  join(xdgDirOf(env, home, 'XDG_STATE_HOME', ['.local', 'state']), APP_DIR);

export const hostConfigDirOf = (
  env: Env = process.env,
  home: string = homedir(),
): string => join(xdgDirOf(env, home, 'XDG_CONFIG_HOME', ['.config']), APP_DIR);
