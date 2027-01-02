export const SHARED_MACHINES_KEY = 'gemba.machines';

const VALID_MACHINE_STATES = new Set<string>([
  'connected',
  'unreachable',
  'needs_login',
  'asleep',
  'reconnecting',
]);

export type SharedMachineState =
  'connected' | 'unreachable' | 'needs_login' | 'asleep' | 'reconnecting';

export type SharedMachineEntry = {
  name: string | null;
  host?: string;
  target: string | null;
  via?: boolean;
  state: SharedMachineState;
  why?: string;
  hasGemba: boolean;
};

export type MachineLike = {
  name?: string | null;
  target?: string | null;
  via?: boolean;
  state?: string | null;
  why?: string | null;
};

const normalizeState = (
  state: string | null | undefined,
): SharedMachineState =>
  typeof state === 'string' && VALID_MACHINE_STATES.has(state)
    ? (state as SharedMachineState)
    : 'unreachable';

export const toSharedMachines = (
  machines: readonly MachineLike[],
  reconnecting: Record<string, unknown>,
  hasGemba: (machine: string | null) => boolean,
): SharedMachineEntry[] => {
  const entries: SharedMachineEntry[] = [];
  const seen = new Set<string>();

  for (const machine of machines) {
    const name =
      typeof machine.name === 'string' && machine.name.length > 0
        ? machine.name
        : null;
    const key = name ?? 'local';
    if (seen.has(key)) continue;
    seen.add(key);

    const isReconnecting = name !== null && Object.hasOwn(reconnecting, name);
    const entry: SharedMachineEntry = {
      name,
      target:
        typeof machine.target === 'string' && machine.target.length > 0
          ? machine.target
          : null,
      state: isReconnecting ? 'reconnecting' : normalizeState(machine.state),
      hasGemba: hasGemba(name),
    };
    if (typeof machine.via === 'boolean') {
      entry.via = machine.via;
    }
    if (typeof machine.why === 'string' && machine.why.length > 0) {
      entry.why = machine.why;
    }
    entries.push(entry);
  }

  for (const name of Object.keys(reconnecting)) {
    if (seen.has(name)) continue;
    seen.add(name);
    entries.push({
      name,
      target: null,
      state: 'reconnecting',
      hasGemba: hasGemba(name),
    });
  }

  return entries;
};

export const readSharedMachines = (raw: unknown): SharedMachineEntry[] => {
  if (!Array.isArray(raw)) return [];
  const entries: SharedMachineEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rawEntry = item as Record<string, unknown>;
    const name =
      typeof rawEntry.name === 'string' && rawEntry.name.length > 0
        ? rawEntry.name
        : rawEntry.name === null
          ? null
          : undefined;
    if (name === undefined) continue;
    const target =
      typeof rawEntry.target === 'string' && rawEntry.target.length > 0
        ? rawEntry.target
        : null;
    const state =
      typeof rawEntry.state === 'string' &&
      VALID_MACHINE_STATES.has(rawEntry.state)
        ? (rawEntry.state as SharedMachineState)
        : null;
    if (state === null) continue;
    const entry: SharedMachineEntry = {
      name,
      target,
      state,
      hasGemba: rawEntry.hasGemba === true,
    };
    if (typeof rawEntry.via === 'boolean') {
      entry.via = rawEntry.via;
    }
    if (typeof rawEntry.why === 'string' && rawEntry.why.length > 0) {
      entry.why = rawEntry.why;
    }
    entries.push(entry);
  }
  return entries;
};
