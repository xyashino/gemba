import type {
  SharedMachineEntry,
  SharedMachineState,
} from '../../../shared/domain/gemba-machine.ts';
import type { ExecFn } from '../../../shared/integration/herdr-exec.ts';
import { errorOutputOf, parseJson } from './mappers.ts';

export const HC_MACHINE_LS_TIMEOUT_MS = 5000;

const VALID_HC_STATES = new Set<string>([
  'connected',
  'unreachable',
  'needs_login',
  'asleep',
  'reconnecting',
]);

export type HcMachineEntry = {
  name: string;
  host: string | null;
  target: string | null;
  state: SharedMachineState;
  why?: string;
  version?: string;
};

export type HcMachineListResult =
  | { ok: true; machines: HcMachineEntry[] }
  | { ok: false; error: string; machines: [] };

const trimmedOrNull = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;

const normalizeHcState = (value: unknown): SharedMachineState =>
  typeof value === 'string' && VALID_HC_STATES.has(value)
    ? (value as SharedMachineState)
    : 'unreachable';

export const parseHcMachineList = (stdout: string): HcMachineEntry[] | null => {
  const parsed = parseJson<unknown>(stdout);
  if (!parsed || typeof parsed !== 'object') return null;
  const rawList = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as { machines?: unknown }).machines)
      ? (parsed as { machines: unknown[] }).machines
      : null;
  if (!rawList) return null;

  const entries: HcMachineEntry[] = [];
  const seen = new Set<string>();
  for (const item of rawList) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const raw = item as Record<string, unknown>;
    const name = trimmedOrNull(raw.name);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const entry: HcMachineEntry = {
      name,
      host: trimmedOrNull(raw.host),
      target: trimmedOrNull(raw.target),
      state: normalizeHcState(raw.state),
    };
    const why = trimmedOrNull(raw.why);
    if (why !== null) entry.why = why;
    const version = trimmedOrNull(raw.version);
    if (version !== null) entry.version = version;
    entries.push(entry);
  }
  return entries;
};

export const toSharedMachineEntries = (
  machines: readonly HcMachineEntry[],
): SharedMachineEntry[] =>
  machines.map((machine) => {
    const entry: SharedMachineEntry = {
      name: machine.name,
      target: machine.target,
      state: machine.state,
      hasGemba: true,
    };
    if (machine.host !== null) entry.host = machine.host;
    if (machine.why !== undefined) entry.why = machine.why;
    return entry;
  });

export const listHcMachines = async (
  execLocal: ExecFn,
  timeoutMs = HC_MACHINE_LS_TIMEOUT_MS,
): Promise<HcMachineListResult> => {
  try {
    const res = await execLocal('hc', ['machine', 'ls', '--json'], timeoutMs);
    if (res.code !== 0) {
      return {
        ok: false,
        error: errorOutputOf(
          res.stdout,
          res.stderr,
          `hc machine ls exited ${res.code}`,
        ),
        machines: [],
      };
    }
    const machines = parseHcMachineList(res.stdout);
    if (!machines) {
      return {
        ok: false,
        error: 'Failed to parse hc machine ls --json output',
        machines: [],
      };
    }
    return { ok: true, machines };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      error: `hc unavailable: ${reason}`,
      machines: [],
    };
  }
};
