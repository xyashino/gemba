import type { ExecOptions, ExecResult } from 'herdr';
import { parseGembaSpace } from '../../../shared/domain/gemba-space.ts';
import type { SpaceRowLike } from '../domain/gemba-spaces.ts';

const PROBE_TIMEOUT_MS = 5000;
const FALLBACK_PROBE_SCRIPT = '"$HOME/.local/bin/gc" --version';

export type ProbeExecFn = (
  cmd: string,
  args: readonly string[],
  opts?: ExecOptions,
) => Promise<ExecResult>;

export type GembaProbeController = {
  hasGemba: (
    machine: string | null | undefined,
    rows: readonly SpaceRowLike[],
  ) => boolean;
  probe: (
    machine: string | null | undefined,
    notify: () => void,
  ) => Promise<void>;
};

export const createGembaProbeController = (
  execFn: ProbeExecFn,
): GembaProbeController => {
  const available = new Map<string, boolean>();
  const probing = new Set<string>();

  return {
    hasGemba: (machine, rows) => {
      if (rows.some((r) => Boolean(parseGembaSpace(r.w.name)))) return true;
      return available.get(machine ?? 'local') === true;
    },
    probe: async (machine, notify) => {
      const key = machine ?? 'local';
      if (available.get(key) === true || probing.has(key)) return;
      probing.add(key);
      try {
        const opts: ExecOptions = machine
          ? { on: machine, timeout: PROBE_TIMEOUT_MS }
          : { timeout: PROBE_TIMEOUT_MS };
        let ok = false;
        try {
          const res = await execFn('gc', ['--version'], opts);
          ok = res.code === 0;
        } catch {
          ok = false;
        }
        if (!ok) {
          const fallback = await execFn(
            'sh',
            ['-c', FALLBACK_PROBE_SCRIPT],
            opts,
          );
          ok = fallback.code === 0;
        }
        available.set(key, ok);
      } catch {
        available.set(key, false);
      } finally {
        probing.delete(key);
        notify();
      }
    },
  };
};
