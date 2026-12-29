import { MODAL_FIELDS } from '../../configuration/constraints.ts';
import {
  emptyOrderDraft,
  formatCreatedOrderNotice,
  isSafeHttpUrl,
  keyTextOf,
  validateOrderDraft,
} from '../../domain/format.ts';
import type { KeyInput } from '../../domain/models.ts';
import { errorOutputOf, parseCreatedOrder } from '../../integration/mappers.ts';
import type { DashboardRepository } from '../../integration/repository.ts';
import type { DashboardStore } from '../store.ts';
import { refreshDashboard } from './refresh.ts';

export type ModalKeyOutcome = 'handled' | 'ignored' | 'submit' | 'paste';

export const openNewOrder = (store: DashboardStore): void => {
  const lines = store.state.inbox?.lines ?? [];
  store.state.newOrderDraft = emptyOrderDraft(lines[0] ?? '');
  store.state.newOrderField = 'title';
  store.state.newOrderError = null;
  store.state.newOrderOpen = true;
};

export const closeNewOrder = (store: DashboardStore): void => {
  if (store.state.busy === 'Create order') return;
  store.state.newOrderOpen = false;
  store.state.newOrderError = null;
};

export const applyClipboardPaste = (
  store: DashboardStore,
  value: string | null | undefined,
): void => {
  if (typeof value !== 'string' || value.length === 0) return;
  const field = store.state.newOrderField;
  const clean = field === 'body' ? value : value.replaceAll(/[\r\n]+/g, ' ');
  store.state.newOrderDraft[field] =
    `${store.state.newOrderDraft[field]}${clean}`;
  store.state.newOrderError = null;
};

export const applyModalKey = (
  store: DashboardStore,
  e: KeyInput,
): ModalKeyOutcome => {
  if (!store.state.newOrderOpen) return 'ignored';
  const mod = Boolean(e.modifiers?.control || e.modifiers?.platform);
  if (e.key === 'escape') {
    closeNewOrder(store);
    return 'handled';
  }
  if (e.key === 'tab') {
    const idx = MODAL_FIELDS.indexOf(store.state.newOrderField);
    const delta = e.modifiers?.shift ? -1 : 1;
    const next = (idx + delta + MODAL_FIELDS.length) % MODAL_FIELDS.length;
    store.state.newOrderField = MODAL_FIELDS[next] ?? 'title';
    return 'handled';
  }
  if (mod && e.key === 'enter') return 'submit';
  if (mod && e.key === 'v') return 'paste';
  if (mod || e.modifiers?.alt) return 'ignored';
  if (e.key === 'backspace') {
    const field = store.state.newOrderField;
    store.state.newOrderDraft[field] = store.state.newOrderDraft[field].slice(
      0,
      -1,
    );
    store.state.newOrderError = null;
    return 'handled';
  }
  if (e.key === 'enter') {
    if (store.state.newOrderField === 'body') {
      store.state.newOrderDraft.body = `${store.state.newOrderDraft.body}\n`;
    } else {
      const idx = MODAL_FIELDS.indexOf(store.state.newOrderField);
      store.state.newOrderField = MODAL_FIELDS[idx + 1] ?? 'body';
    }
    store.state.newOrderError = null;
    return 'handled';
  }
  const text = keyTextOf(e);
  if (text !== null) {
    const field = store.state.newOrderField;
    store.state.newOrderDraft[field] =
      `${store.state.newOrderDraft[field]}${text}`;
    store.state.newOrderError = null;
    return 'handled';
  }
  return 'ignored';
};

export const submitNewOrder = async (
  store: DashboardStore,
  repo: DashboardRepository,
  notify: () => void,
): Promise<void> => {
  if (store.state.busy) return;
  const validation = validateOrderDraft(
    store.state.newOrderDraft,
    store.state.inbox?.lines ?? [],
  );
  if (!validation.ok) {
    store.state.newOrderError = validation.error;
    notify();
    return;
  }
  const args = [
    'orders',
    'create',
    '--title',
    validation.title,
    '--line',
    validation.line,
    '--priority',
    validation.priority,
  ];
  if (validation.rawSlug) args.push('--slug', validation.rawSlug);
  if (validation.parent) args.push('--parent', validation.parent);
  if (validation.body.trim()) args.push('--body', validation.body);
  args.push('--import', '--json');
  store.state.busy = 'Create order';
  store.state.newOrderError = null;
  store.state.notice = null;
  store.state.noticeUrl = null;
  notify();
  try {
    const res = await repo.runGenba(args);
    if (res.code !== 0) {
      throw new Error(
        errorOutputOf(
          res.stdout,
          res.stderr,
          `genba orders create exited ${res.code}`,
        ),
      );
    }
    const created = parseCreatedOrder(res.stdout) ?? {
      issueNumber: null,
      issueUrl: null,
      slug: validation.slug,
    };
    store.state.newOrderOpen = false;
    store.state.newOrderDraft = emptyOrderDraft(validation.line);
    store.state.notice = formatCreatedOrderNotice(created);
    store.state.noticeUrl = isSafeHttpUrl(created.issueUrl)
      ? created.issueUrl
      : null;
    store.state.busy = null;
    await refreshDashboard(store, repo, notify, {
      forceChecks: true,
      forceSnapshot: true,
    });
  } catch (err) {
    store.state.newOrderError =
      err instanceof Error ? err.message : String(err);
    store.state.busy = null;
    notify();
  }
};
