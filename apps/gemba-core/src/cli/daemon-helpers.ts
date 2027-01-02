import { z } from 'zod';
import type { CliDeps } from './context.ts';
import { CliError } from './context.ts';

export const STOP_TIMEOUT_MS = 10_000;
export const POLL_MS = 100;
export const MAX_CELLS = 32;

export const cellCountSchema = z
  .string()
  .regex(/^\d+$/, `cell count must be 0-${MAX_CELLS}`)
  .transform(Number)
  .pipe(z.number().int().min(0).max(MAX_CELLS));

export const parseCellCount = (value: string): number => {
  const count = Number(value);
  if (!/^\d+$/.test(value) || count > MAX_CELLS) {
    throw new CliError(`cell count must be 0-${MAX_CELLS}, found "${value}"`);
  }
  return count;
};

export const waitForProcessExit = async (
  deps: CliDeps,
  pid: number,
  label = 'daemon',
): Promise<void> => {
  const deadline = Date.now() + STOP_TIMEOUT_MS;
  while (deps.process.isAlive(pid)) {
    if (Date.now() > deadline) {
      throw new CliError(`${label} ${pid} did not exit`);
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
};
