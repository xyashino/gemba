import { ACTIVITY_LIMIT } from '../configuration/constraints.ts';
import type { ActivityEvent, OrderDetail } from './models.ts';

const PURE_AGENT_EVENT_KINDS = new Set([
  'agent',
  'agent_turn',
  'agent_output',
  'agent_thinking',
  'token_usage',
]);

export type IncrementalEventEffect = {
  activity: ActivityEvent[];
  orderDetails: Record<string, OrderDetail>;
  invalidatedSlug: string | null;
  shouldReloadQueue: boolean;
  shouldReloadInboxAndStats: boolean;
};

const toActivityEvent = (raw: unknown): ActivityEvent | null => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const payload =
    obj.event && typeof obj.event === 'object' && !Array.isArray(obj.event)
      ? (obj.event as Record<string, unknown>)
      : obj;
  if (typeof payload.kind !== 'string' || payload.kind.length === 0) {
    return null;
  }
  const timestamp =
    typeof payload.timestamp === 'string' && payload.timestamp.length > 0
      ? payload.timestamp
      : new Date().toISOString();
  const cellId =
    typeof payload.cellId === 'string' && payload.cellId.length > 0
      ? payload.cellId
      : 'factory';
  const orderSlug =
    typeof payload.orderSlug === 'string' && payload.orderSlug.length > 0
      ? payload.orderSlug
      : typeof payload.slug === 'string' && payload.slug.length > 0
        ? payload.slug
        : undefined;
  const stationId =
    typeof payload.stationId === 'string' && payload.stationId.length > 0
      ? payload.stationId
      : undefined;
  const summary =
    typeof payload.summary === 'string' && payload.summary.length > 0
      ? payload.summary
      : payload.kind;
  return {
    timestamp,
    kind: payload.kind,
    ...(orderSlug ? { orderSlug } : {}),
    cellId,
    ...(stationId ? { stationId } : {}),
    summary,
  };
};

const isPureAgentEvent = (kind: string): boolean =>
  PURE_AGENT_EVENT_KINDS.has(kind) || kind.startsWith('agent_');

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
