import { basename } from 'node:path';
import type {
  HerdrCoreFactKind,
  HerdrCoreFactPayload,
  HerdrCoreFactStatus,
} from './herdr-core.ts';
import type { AgentStatus } from './runner.port.ts';

const MAX_NAME_LEN = 32;
const MAX_LABEL_LEN = 64;
const MAX_FOREGROUND_LEN = 64;
const EVENT_KINDS = new Set<string>([
  'created',
  'status',
  'turn',
  'foreground',
  'finished',
  'lost',
  'restarted',
  'removed',
]);
const AGENT_STATUSES = new Set<string>([
  'working',
  'idle',
  'done',
  'blocked',
  'error',
]);

const isAgentStatus = (value: unknown): value is AgentStatus =>
  typeof value === 'string' && AGENT_STATUSES.has(value);

const isBlockedStatus = (value: unknown): boolean =>
  value === 'blocked' || value === 'exited' || value === 'dead';

const statusOf = (value: unknown): HerdrCoreFactStatus | undefined => {
  if (!isRecord(value) || typeof value['state'] !== 'string') return undefined;
  const status: HerdrCoreFactStatus = { state: value['state'] };
  const kind = stringOrNull(value['kind']);
  if (kind !== undefined) status.kind = kind;
  if (typeof value['msg'] === 'string') status.msg = value['msg'];
  const progress = numberOrNull(value['progress']);
  if (progress !== undefined) status.progress = progress;
  return status;
};

const conciseForegroundOf = (
  data: Record<string, unknown>,
): string | undefined => {
  const raw = data['foreground'] ?? data['command'] ?? data['name'];
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  const first = splitCommand(trimmed)[0];
  if (first === undefined || first.length === 0) return undefined;
  const name = basename(first).trim().slice(0, MAX_FOREGROUND_LEN);
  return name.length > 0 ? name : undefined;
};

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const numberOrNull = (value: unknown): number | null | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value === null) return null;
  return undefined;
};

export const stringOrNull = (value: unknown): string | null | undefined => {
  if (typeof value === 'string') return value;
  if (value === null) return null;
  return undefined;
};

export const isFactKind = (value: unknown): value is HerdrCoreFactKind =>
  typeof value === 'string' && EVENT_KINDS.has(value);

export const agentStatusOf = (
  value: unknown,
): { status: AgentStatus; msg?: string } | undefined => {
  if (isAgentStatus(value)) return { status: value };
  if (!isRecord(value)) return undefined;
  const raw = value['state'] ?? value['status'];
  if (!isAgentStatus(raw)) return undefined;
  const msg = typeof value['msg'] === 'string' ? value['msg'] : undefined;
  return msg !== undefined ? { status: raw, msg } : { status: raw };
};

export const splitCommand = (command: string): string[] => {
  const tokens: string[] = [];
  let current = '';
  let inToken = false;
  let quote: "'" | '"' | undefined;

  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!;
    if (quote === "'") {
      if (ch === "'") {
        quote = undefined;
      } else {
        current += ch;
      }
      continue;
    }
    if (quote === '"') {
      if (ch === '"') {
        quote = undefined;
      } else if (ch === '\\' && i + 1 < command.length) {
        const next = command[i + 1]!;
        if (next === '"' || next === '\\') {
          current += next;
          i += 1;
        } else {
          current += ch;
        }
      } else {
        current += ch;
      }
      continue;
    }
    if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(current);
        current = '';
        inToken = false;
      }
      continue;
    }
    inToken = true;
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === '\\' && i + 1 < command.length) {
      current += command[i + 1]!;
      i += 1;
    } else {
      current += ch;
    }
  }
  if (inToken) tokens.push(current);
  return tokens;
};

export const factPayloadOf = (
  kind: HerdrCoreFactKind,
  address: string,
  data: Record<string, unknown> | undefined,
  seq: number | undefined,
): HerdrCoreFactPayload => {
  const payload: HerdrCoreFactPayload = { kind, address };
  if (seq !== undefined) payload.seq = seq;
  if (data === undefined) return payload;
  if (typeof data['state'] === 'string') payload.state = data['state'];
  const exitCode = numberOrNull(data['exit_code']);
  if (exitCode !== undefined) payload.exitCode = exitCode;
  const signal = numberOrNull(data['signal']);
  if (signal !== undefined) payload.signal = signal;
  const reason = stringOrNull(data['reason']);
  if (reason !== undefined) payload.reason = reason;
  const status =
    statusOf(data['status']) ??
    (kind === 'status' ? statusOf(data) : undefined);
  if (status !== undefined) payload.status = status;
  if (typeof data['turn'] === 'number' && Number.isFinite(data['turn'])) {
    payload.turn = data['turn'];
  }
  if (kind === 'foreground') {
    const foreground = conciseForegroundOf(data);
    if (foreground !== undefined) payload.foreground = foreground;
  }
  return payload;
};

export const sanitizeName = (value: string, fallback: string): string => {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, MAX_NAME_LEN)
    .replace(/[-_]+$/g, '');
  return cleaned.length > 0 ? cleaned : fallback;
};

export const sanitizeLabel = (value: string): string =>
  value
    .replace(/[^A-Za-z0-9._:/-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_LABEL_LEN);

export const isSendAccepted = (result: unknown): boolean => {
  if (!isRecord(result)) return true;
  if (result['ok'] === false || result['sent'] === false) return false;
  if (result['blocked'] === true || result['error']) return false;
  return (
    !isBlockedStatus(result['status']) && !isBlockedStatus(result['state'])
  );
};

export const isInterruptAccepted = (result: unknown): boolean => {
  if (!isRecord(result)) return true;
  if (result['ok'] === false || result['stopped'] === false) return false;
  if (result['outcome'] === 'exited') return false;
  if (result['error']) return false;
  return (
    !isBlockedStatus(result['status']) && !isBlockedStatus(result['state'])
  );
};

export const parseRunResult = (
  result: unknown,
): { address: string; pid?: number } => {
  if (!isRecord(result)) {
    throw new Error('hc terminal.run returned no address');
  }
  const address = result['address'];
  if (typeof address !== 'string' || address.length === 0) {
    throw new Error('hc terminal.run returned no address');
  }
  const pid =
    typeof result['pid'] === 'number' && Number.isFinite(result['pid'])
      ? result['pid']
      : undefined;
  return pid !== undefined ? { address, pid } : { address };
};
