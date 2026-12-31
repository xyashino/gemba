import { ACTIVITY_LIMIT } from '../configuration/constraints.ts';
import type { ActivityEvent, OrderDetail } from './models.ts';

const PURE_AGENT_EVENT_KINDS = new Set([
  'agent',
  'agent_turn',
  'agent_output',
  'agent_thinking',
  'token_usage',
]);

const CELL_ON_RE = /\bon\s+(cell[-_][a-z0-9_-]+)\b/i;

export type IncrementalEventEffect = {
  activity: ActivityEvent[];
  orderDetails: Record<string, OrderDetail>;
  invalidatedSlug: string | null;
  shouldReloadQueue: boolean;
  shouldReloadInboxAndStats: boolean;
};

const nonEmptyString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

const extractCellId = (payload: Record<string, unknown>): string => {
  const direct = nonEmptyString(payload.cellId);
  if (direct) return direct;
  if (typeof payload.detail === 'string') {
    const match = CELL_ON_RE.exec(payload.detail);
    if (match?.[1]) return match[1];
  }
  return 'factory';
};

const isPureAgentEvent = (kind: string): boolean =>
  PURE_AGENT_EVENT_KINDS.has(kind) || kind.startsWith('agent_');

export const toActivityEvent = (raw: unknown): ActivityEvent | null => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const payload =
    obj.event && typeof obj.event === 'object' && !Array.isArray(obj.event)
      ? (obj.event as Record<string, unknown>)
      : obj;
  const kind = nonEmptyString(payload.kind) ?? nonEmptyString(payload.type);
  if (!kind) return null;
  const timestamp =
    nonEmptyString(payload.timestamp) ??
    nonEmptyString(payload.at) ??
    new Date().toISOString();
  const cellId = extractCellId(payload);
  const orderSlug =
    nonEmptyString(payload.orderSlug) ??
    nonEmptyString(payload.slug) ??
    nonEmptyString(payload.order);
  const stationId =
    nonEmptyString(payload.stationId) ?? nonEmptyString(payload.station);
  const summary =
    nonEmptyString(payload.summary) ??
    nonEmptyString(payload.detail) ??
    nonEmptyString(payload.status) ??
    kind;
  return {
    timestamp,
    kind,
    ...(orderSlug ? { orderSlug } : {}),
    cellId,
    ...(stationId ? { stationId } : {}),
    summary,
  };
};

export const applyLiveEvents = (
  currentActivity: readonly ActivityEvent[],
  currentOrderDetails: Record<string, OrderDetail>,
  rawEvents: readonly unknown[],
): IncrementalEventEffect => {
  const appended: ActivityEvent[] = [];
  const nextDetails = { ...currentOrderDetails };
  let invalidatedSlug: string | null = null;
  let shouldReloadQueue = false;
  let shouldReloadInboxAndStats = false;

  for (const raw of rawEvents) {
    const event = toActivityEvent(raw);
    if (!event) continue;
    appended.push(event);
    if (event.orderSlug && Object.hasOwn(nextDetails, event.orderSlug)) {
      delete nextDetails[event.orderSlug];
      invalidatedSlug = event.orderSlug;
    }
    if (!isPureAgentEvent(event.kind)) {
      shouldReloadQueue = true;
      shouldReloadInboxAndStats = true;
    }
  }

  const activity =
    appended.length > 0
      ? [...appended.reverse(), ...currentActivity].slice(0, ACTIVITY_LIMIT)
      : currentActivity.slice();

  return {
    activity,
    orderDetails: nextDetails,
    invalidatedSlug,
    shouldReloadQueue,
    shouldReloadInboxAndStats,
  };
};
