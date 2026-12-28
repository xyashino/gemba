import { exec, window } from 'herdr';
import type { ExecOptions, ExecResult } from 'herdr';

const URL_OPEN_TIMEOUT_MS = 5000;

export type ExecTarget = {
  machine: string | null;
  cwd: string | null;
};

export type ExecFn = (
  cmd: string,
  args: readonly string[],
  timeout?: number,
) => Promise<ExecResult>;

export type OpenUrlFn = (url: string) => Promise<ExecResult>;

export const createTargetExecutor =
  (getTarget: () => ExecTarget, defaultTimeoutMs: number): ExecFn =>
  (cmd, args, timeout = defaultTimeoutMs) => {
    const { machine, cwd } = getTarget();
    const opts: ExecOptions = { timeout };
    if (machine) opts.on = machine;
    if (cwd) opts.cwd = cwd;
    return exec(cmd, args, opts);
  };

export const openExternalUrl: OpenUrlFn = (url) => {
  const platform = window()?.platform;
  if (platform === 'windows') {
    return exec('cmd', ['/c', 'start', '', url], {
      timeout: URL_OPEN_TIMEOUT_MS,
    });
  }
  const opener = platform === 'macos' ? 'open' : 'xdg-open';
  return exec(opener, [url], { timeout: URL_OPEN_TIMEOUT_MS });
};
