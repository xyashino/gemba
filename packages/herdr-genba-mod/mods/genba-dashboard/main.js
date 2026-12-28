import { View, div, image, svg } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { checking, exec, props, run, spaces, theme, window } from 'herdr';
import { isSafeHttpUrl, renderPrPreview } from './pr-preview.js';

const REFRESH_MS = 10000;
const DEFAULT_TIMEOUT_MS = 15000;
const REBASE_TIMEOUT_MS = 300000;
const PAGE_SIZE = 10;
const STATUS_FILTERS = [
  'all',
  'running',
  'blocked',
  'queued',
  'delivered',
  'merged',
];
const STATS_RANGES = [
  { id: 'all', label: 'All time' },
  { id: '24h', label: '24h' },
  { id: '7d', label: '7d' },
  { id: '30d', label: '30d' },
];
const TABS = [
  { id: 'queue', label: 'Queue' },
  { id: 'inbox', label: 'Inbox' },
  { id: 'incidents', label: 'Incidents' },
  { id: 'stats', label: 'Stats' },
];
const INBOX_STATE_ORDER = ['ready', 'invalid', 'not_queued', 'known'];
const ORDER_PRIORITIES = ['low', 'medium', 'high', 'critical'];
const MODAL_FIELDS = ['title', 'slug', 'body'];
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SHIFT_CHAR_MAP = {
  1: '!',
  2: '@',
  3: '#',
  4: '$',
  5: '%',
  6: '^',
  7: '&',
  8: '*',
  9: '(',
  0: ')',
  '-': '_',
  '=': '+',
  '[': '{',
  ']': '}',
  '\\': '|',
  ';': ':',
  "'": '"',
  ',': '<',
  '.': '>',
  '/': '?',
  '`': '~',
};
const STATUS_ORDER = [
  'running',
  'blocked',
  'queued',
  'delivered',
  'merged',
  'closed',
  'cancelled',
];

const DARK_PALETTE = {
  backdrop: 'mods/genba-dashboard/art/backdrop-dark.svg',
  canvas: '#12100E',
  rail: '#171411E8',
  header: '#181411E0',
  panel: '#1C1814DD',
  panelSelected: '#251F1AEF',
  panelHover: '#26201AE6',
  inset: '#14110EE8',
  buttonBg: '#221D18E6',
  buttonHover: '#2E2620F0',
  border: '#342B22',
  borderStrong: '#4A3D30',
  ink: '#EFE8DA',
  muted: '#A69A88',
  dim: '#756A5D',
  shu: '#D14836',
  shuSoft: '#D1483624',
  shuBorder: '#D1483688',
  kin: '#C9A45C',
  kinSoft: '#C9A45C20',
  kinMuted: '#C9A45C66',
  hisui: '#5D9C76',
  hisuiSoft: '#5D9C7622',
  aizome: '#6892C2',
  aizomeSoft: '#6892C222',
  sealInk: '#FAF3E6',
};

const LIGHT_PALETTE = {
  backdrop: 'mods/genba-dashboard/art/backdrop-light.svg',
  canvas: '#F5F0E6',
  rail: '#EFE8DBEC',
  header: '#F5EFE3E6',
  panel: '#FAF6EDE3',
  panelSelected: '#EFE7D8F2',
  panelHover: '#F2EBDDE8',
  inset: '#F0E8DAEA',
  buttonBg: '#F4EDE0E8',
  buttonHover: '#E8DFCEEE',
  border: '#D5C9B6',
  borderStrong: '#B8A68C',
  ink: '#1F1A15',
  muted: '#5E5346',
  dim: '#877A6A',
  shu: '#B83828',
  shuSoft: '#B838281A',
  shuBorder: '#B8382877',
  kin: '#9C7629',
  kinSoft: '#9C76291A',
  kinMuted: '#9C762966',
  hisui: '#397352',
  hisuiSoft: '#3973521A',
  aizome: '#2F5882',
  aizomeSoft: '#2F58821A',
  sealInk: '#FAF5EB',
};

const isLightHex = (hex) => {
  if (typeof hex !== 'string' || !hex.startsWith('#') || hex.length < 7) {
    return false;
  }
  const r = Number.parseInt(hex.slice(1, 3), 16);
  const g = Number.parseInt(hex.slice(3, 5), 16);
  const b = Number.parseInt(hex.slice(5, 7), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return false;
  return 0.299 * r + 0.587 * g + 0.114 * b > 145;
};

const paletteOf = (t) =>
  isLightHex(t?.background) ? LIGHT_PALETTE : DARK_PALETTE;

const statusTone = (p, status) => {
  switch (status) {
    case 'running':
      return { fg: p.aizome, bg: p.aizomeSoft };
    case 'blocked':
    case 'failing':
    case 'failed':
    case 'invalid':
      return { fg: p.shu, bg: p.shuSoft };
    case 'delivered':
    case 'merged':
    case 'passing':
    case 'passed':
    case 'ready':
      return { fg: p.hisui, bg: p.hisuiSoft };
    case 'queued':
    case 'pending':
      return { fg: p.kin, bg: p.kinSoft };
    default:
      return { fg: p.dim, bg: p.inset };
  }
};

const statusLabelOf = (status) => status;

const summarizeRebase = (stdout) => {
  const report = parseJson(stdout);
  const entries = Array.isArray(report?.entries) ? report.entries : null;
  if (!entries) return 'Rebase ok';
  const rebased = entries.filter(
    (e) => e.status === 'rebased-clean' || e.status === 'rebased-agent',
  ).length;
  const failed = entries.filter((e) => e.status === 'failed').length;
  const skipped = entries.filter((e) => e.status === 'skipped').length;
  return `Rebase: ${rebased} rebased, ${skipped} skipped${failed ? `, ${failed} failed` : ''}`;
};

const formatDuration = (ms) => {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '0s';
  const totalSec = Math.floor(ms / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
};

const formatNumber = (value) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(value);
};

const formatCost = (value) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '$0.00';
  return `$${value.toFixed(value < 1 ? 4 : 2)}`;
};

const parseJson = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const inboxTone = (p, state) => {
  switch (state) {
    case 'ready':
      return { fg: p.hisui, bg: p.hisuiSoft };
    case 'invalid':
      return { fg: p.shu, bg: p.shuSoft };
    case 'not_queued':
      return { fg: p.kin, bg: p.kinSoft };
    default:
      return { fg: p.dim, bg: p.inset };
  }
};

const sortInboxFiles = (files) =>
  (files ?? []).slice().sort((a, b) => {
    const rankA = INBOX_STATE_ORDER.indexOf(a.state);
    const rankB = INBOX_STATE_ORDER.indexOf(b.state);
    const orderA = rankA === -1 ? INBOX_STATE_ORDER.length : rankA;
    const orderB = rankB === -1 ? INBOX_STATE_ORDER.length : rankB;
    if (orderA !== orderB) return orderA - orderB;
    const nameA = a.slug ?? a.path ?? '';
    const nameB = b.slug ?? b.path ?? '';
    return nameA.localeCompare(nameB);
  });

const slugifyTitle = (title) =>
  title
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '');

const emptyOrderDraft = (line) => ({
  title: '',
  slug: '',
  line: line ?? '',
  priority: 'medium',
  parent: '',
  body: '',
});

const keyTextOf = (e) => {
  if (typeof e.key_char === 'string' && e.key_char.length > 0) {
    return e.key_char;
  }
  const key = e.key;
  if (key === 'space') return ' ';
  if (typeof key !== 'string' || key.length !== 1) return null;
  if (e.modifiers?.shift) return SHIFT_CHAR_MAP[key] ?? key.toUpperCase();
  return key;
};

export default class GenbaDashboard extends View {
  constructor() {
    super();
    this.tab = 'queue';
    this.filter = 'all';
    this.statsRange = 'all';
    this.page = 0;
    this.selectedSlug = null;
    this.selectedInboxPath = null;
    this.confirmKey = null;
    this.loading = false;
    this.busy = null;
    this.error = null;
    this.notice = null;
    this.queue = null;
    this.checksBySlug = {};
    this.orderDetails = {};
    this.loadingDetailSlug = null;
    this.inbox = null;
    this.incidents = [];
    this.stats = null;
    this.version = null;
    this.prPreview = null;
    this.previewFocus = null;
    this.newOrderOpen = false;
    this.newOrderField = 'title';
    this.newOrderError = null;
    this.newOrderDraft = emptyOrderDraft('');
    this.modalFocus = null;
  }

  target() {
    const p = props() ?? {};
    const machine =
      typeof p.machine === 'string' && p.machine ? p.machine : null;
    let cwd = typeof p.cwd === 'string' && p.cwd ? p.cwd : null;
    if (!cwd) {
      const list = spaces().filter((s) => (s.machine ?? null) === machine);
      const genbaSpace = list.find((s) => (s.name ?? '').startsWith('genba:'));
      const fallback = genbaSpace ?? list[0];
      if (fallback?.folder) cwd = fallback.folder;
    }
    return { machine, cwd };
  }

  init(_props, cx) {
    if (checking()) return;
    this.refresh(cx);
    cx.timer.every(REFRESH_MS, (timerCx) => {
      if (!this.loading && !this.busy && !this.newOrderOpen) {
        this.refresh(timerCx);
      }
    });
  }

  execTarget(cmd, args, timeout = DEFAULT_TIMEOUT_MS) {
    const { machine, cwd } = this.target();
    const opts = { timeout };
    if (machine) opts.on = machine;
    if (cwd) opts.cwd = cwd;
    return exec(cmd, args, opts);
  }

  async runGenba(args, timeout = DEFAULT_TIMEOUT_MS) {
    return this.execTarget('genba', args, timeout);
  }

  openUrl(url) {
    if (!url) return;
    const platform = window()?.platform;
    if (platform === 'windows') {
      exec('cmd', ['/c', 'start', '', url], { timeout: 5000 }).catch(() => {});
      return;
    }
    const opener = platform === 'macos' ? 'open' : 'xdg-open';
    exec(opener, [url], { timeout: 5000 }).catch(() => {});
  }

  spaceForCell(cellId) {
    const { machine } = this.target();
    return spaces().find(
      (s) =>
        (s.machine ?? null) === machine &&
        typeof s.name === 'string' &&
        (s.name === cellId || s.name.endsWith(`:${cellId}`)),
    );
  }

  loadOrderDetail(slug, cx) {
    if (!slug || this.loadingDetailSlug === slug) return;
    this.loadingDetailSlug = slug;
    cx.notify();
    cx.spawn(async (taskCx) => {
      try {
        const res = await this.runGenba(['order', slug, '--json']);
        if (res.code === 0) {
          const parsed = parseJson(res.stdout);
          if (parsed) this.orderDetails[slug] = parsed;
        }
      } catch {
      } finally {
        if (this.loadingDetailSlug === slug) this.loadingDetailSlug = null;
        taskCx.notify();
      }
    });
  }

  refresh(cx) {
    if (checking()) return;
    this.loading = true;
    this.error = null;
    cx.notify();
    cx.spawn(async (taskCx) => {
      try {
        const statsArgs =
          this.statsRange === 'all'
            ? ['stats', '--json']
            : ['stats', '--json', '--since', this.statsRange];
        const [verRes, queueRes, inboxRes, incRes, statsRes, checksRes] =
          await Promise.all([
            this.runGenba(['--version']).catch(() => null),
            this.runGenba(['queue', '--all', '--json']),
            this.runGenba(['orders', 'inbox', '--json']).catch(() => null),
            this.runGenba(['incident', '--json']).catch(() => null),
            this.runGenba(statsArgs).catch(() => null),
            this.runGenba(['checks', '--json'], 20000).catch(() => null),
          ]);
        if (verRes && verRes.code === 0) {
          this.version = verRes.stdout.trim() || null;
        }
        if (queueRes.code !== 0) {
          this.queue = null;
          const msg = `${queueRes.stderr}${queueRes.stdout}`.trim();
          throw new Error(msg || `genba queue exited ${queueRes.code}`);
        }
        const parsedQueue = parseJson(queueRes.stdout);
        if (!parsedQueue) {
          throw new Error('Failed to parse genba queue --json output');
        }
        this.queue = parsedQueue;
        this.inbox =
          inboxRes && inboxRes.code === 0 ? parseJson(inboxRes.stdout) : null;
        if (
          this.selectedInboxPath &&
          !(this.inbox?.files ?? []).some(
            (f) => f.path === this.selectedInboxPath,
          )
        ) {
          this.selectedInboxPath = null;
        }
        this.incidents =
          incRes && incRes.code === 0 ? (parseJson(incRes.stdout) ?? []) : [];
        this.stats =
          statsRes && statsRes.code === 0 ? parseJson(statsRes.stdout) : null;
        const checksRows =
          checksRes && (checksRes.code === 0 || checksRes.code === 2)
            ? parseJson(checksRes.stdout)
            : null;
        if (Array.isArray(checksRows)) {
          const map = {};
          for (const row of checksRows) {
            if (row?.slug) map[row.slug] = row;
          }
          this.checksBySlug = map;
        }
        if (this.selectedSlug) {
          this.loadOrderDetail(this.selectedSlug, taskCx);
        }
      } catch (err) {
        this.error = err instanceof Error ? err.message : String(err);
      } finally {
        this.loading = false;
        taskCx.notify();
      }
    });
  }

  act(label, args, cx, opts = {}) {
    if (this.busy) return;
    this.confirmKey = null;
    this.busy = label;
    this.error = null;
    this.notice = null;
    cx.notify();
    cx.spawn(async (taskCx) => {
      try {
        const res = await this.runGenba(
          args,
          opts.timeout ?? DEFAULT_TIMEOUT_MS,
        );
        if (res.code !== 0) {
          const msg = `${res.stderr}${res.stdout}`.trim();
          throw new Error(msg || `${label} failed (exit ${res.code})`);
        }
        this.notice = opts.formatNotice
          ? opts.formatNotice(res.stdout)
          : `${label} ok`;
        this.busy = null;
        this.refresh(taskCx);
      } catch (err) {
        this.error = err instanceof Error ? err.message : String(err);
        this.busy = null;
        taskCx.notify();
      }
    });
  }

  openNewOrder(cx) {
    const lines = this.inbox?.lines ?? [];
    this.newOrderDraft = emptyOrderDraft(lines[0] ?? '');
    this.newOrderField = 'title';
    this.newOrderError = null;
    this.newOrderOpen = true;
    if (!this.modalFocus && typeof cx.focus_handle === 'function') {
      this.modalFocus = cx.focus_handle();
    }
    this.modalFocus?.focus?.();
    cx.notify();
  }

  closeNewOrder(cx) {
    if (this.busy === 'Create order') return;
    this.newOrderOpen = false;
    this.newOrderError = null;
    cx.notify();
  }

  handleModalKey(e, cx) {
    if (!this.newOrderOpen) return;
    const mod = Boolean(e.modifiers?.control || e.modifiers?.platform);
    if (e.key === 'escape') {
      this.closeNewOrder(cx);
      cx.stop_propagation();
      return;
    }
    if (e.key === 'tab') {
      const idx = MODAL_FIELDS.indexOf(this.newOrderField);
      const delta = e.modifiers?.shift ? -1 : 1;
      const next = (idx + delta + MODAL_FIELDS.length) % MODAL_FIELDS.length;
      this.newOrderField = MODAL_FIELDS[next];
      cx.stop_propagation();
      cx.notify();
      return;
    }
    if (mod && e.key === 'enter') {
      this.submitNewOrder(cx);
      cx.stop_propagation();
      return;
    }
    if (mod && e.key === 'v') {
      cx.stop_propagation();
      if (typeof cx.read_from_clipboard !== 'function') return;
      const pasted = cx.read_from_clipboard();
      const applyPaste = (value) => {
        if (typeof value !== 'string' || value.length === 0) return;
        const clean =
          this.newOrderField === 'body'
            ? value
            : value.replaceAll(/[\r\n]+/g, ' ');
        this.newOrderDraft[this.newOrderField] =
          `${this.newOrderDraft[this.newOrderField]}${clean}`;
        this.newOrderError = null;
      };
      if (pasted && typeof pasted.then === 'function') {
        cx.spawn(async (taskCx) => {
          try {
            applyPaste(await pasted);
          } catch {}
          taskCx.notify();
        });
      } else {
        applyPaste(pasted);
        cx.notify();
      }
      return;
    }
    if (mod || e.modifiers?.alt) return;
    if (e.key === 'backspace') {
      const cur = this.newOrderDraft[this.newOrderField];
      this.newOrderDraft[this.newOrderField] = cur.slice(0, -1);
      this.newOrderError = null;
      cx.stop_propagation();
      cx.notify();
      return;
    }
    if (e.key === 'enter') {
      if (this.newOrderField === 'body') {
        this.newOrderDraft.body = `${this.newOrderDraft.body}\n`;
      } else {
        const idx = MODAL_FIELDS.indexOf(this.newOrderField);
        this.newOrderField = MODAL_FIELDS[idx + 1] ?? 'body';
      }
      this.newOrderError = null;
      cx.stop_propagation();
      cx.notify();
      return;
    }
    const text = keyTextOf(e);
    if (text !== null) {
      this.newOrderDraft[this.newOrderField] =
        `${this.newOrderDraft[this.newOrderField]}${text}`;
      this.newOrderError = null;
      cx.stop_propagation();
      cx.notify();
    }
  }

  submitNewOrder(cx) {
    if (this.busy) return;
    const title = this.newOrderDraft.title.trim();
    const rawSlug = this.newOrderDraft.slug.trim();
    const slug = rawSlug || slugifyTitle(title);
    const lines = this.inbox?.lines ?? [];
    const line = this.newOrderDraft.line || lines[0] || '';
    const priority = this.newOrderDraft.priority || 'medium';
    const parent = this.newOrderDraft.parent;
    const body = this.newOrderDraft.body;
    if (!title) {
      this.newOrderError = 'Title is required.';
      cx.notify();
      return;
    }
    if (!SLUG_RE.test(slug)) {
      this.newOrderError =
        'Slug must be lowercase kebab-case (letters, digits, hyphens).';
      cx.notify();
      return;
    }
    if (!line) {
      this.newOrderError = 'Select a line (none available from inbox).';
      cx.notify();
      return;
    }
    const args = [
      'orders',
      'create',
      '--title',
      title,
      '--line',
      line,
      '--priority',
      priority,
    ];
    if (rawSlug) args.push('--slug', rawSlug);
    if (parent) args.push('--parent', parent);
    if (body.trim()) args.push('--body', body);
    args.push('--import', '--json');
    this.busy = 'Create order';
    this.newOrderError = null;
    this.notice = null;
    cx.notify();
    cx.spawn(async (taskCx) => {
      try {
        const res = await this.runGenba(args);
        if (res.code !== 0) {
          const msg = `${res.stderr}${res.stdout}`.trim();
          throw new Error(msg || `genba orders create exited ${res.code}`);
        }
        const parsed = parseJson(res.stdout);
        const createdSlug = parsed?.slug ?? slug;
        this.newOrderOpen = false;
        this.newOrderDraft = emptyOrderDraft(line);
        this.notice = `Created ${createdSlug}`;
        this.busy = null;
        this.refresh(taskCx);
      } catch (err) {
        this.newOrderError = err instanceof Error ? err.message : String(err);
        this.busy = null;
        taskCx.notify();
      }
    });
  }

  pullRepo(cx) {
    if (this.busy) return;
    this.confirmKey = null;
    this.busy = 'Pull';
    this.error = null;
    this.notice = null;
    cx.notify();
    cx.spawn(async (taskCx) => {
      try {
        const res = await this.execTarget('git', ['pull', '--ff-only'], 30000);
        if (res.code !== 0) {
          const msg = `${res.stderr}${res.stdout}`.trim();
          throw new Error(msg || `git pull failed (exit ${res.code})`);
        }
        const summary = res.stdout.trim().split('\n').pop() || 'Pull ok';
        this.notice = summary.slice(0, 60);
        this.busy = null;
        this.refresh(taskCx);
      } catch (err) {
        this.error = err instanceof Error ? err.message : String(err);
        this.busy = null;
        taskCx.notify();
      }
    });
  }

  confirmButton(id, confirmKey, label, confirmLabel, p, onConfirm, opts = {}) {
    const armed = this.confirmKey === confirmKey;
    return this.button(
      id,
      armed ? confirmLabel : label,
      p,
      (_e, cx) => {
        if (armed) {
          this.confirmKey = null;
          onConfirm(cx);
        } else {
          this.confirmKey = confirmKey;
          cx.notify();
        }
      },
      { ...opts, danger: opts.danger || armed, active: armed && !opts.danger },
    );
  }

  openPrPreview(order, cx) {
    if (!this.previewFocus && typeof cx?.focus_handle === 'function') {
      this.previewFocus = cx.focus_handle();
    }
    this.prPreview = {
      slug: order.slug,
      status: order.status,
      prUrl: order.prUrl ?? null,
      loading: true,
      error: null,
      notice: null,
      data: null,
      mergeMethod: 'squash',
      confirmingMerge: false,
    };
    this.previewFocus?.focus();
    this.loadPrPreview(order.slug, cx);
  }

  loadPrPreview(slug, cx) {
    if (!this.prPreview || this.prPreview.slug !== slug) return;
    this.prPreview.loading = true;
    this.prPreview.error = null;
    cx.notify();
    cx.spawn(async (taskCx) => {
      try {
        const res = await this.runGenba(['pr', 'view', slug, '--json'], 30000);
        if (!this.prPreview || this.prPreview.slug !== slug) return;
        if (res.code !== 0) {
          const msg = `${res.stderr}${res.stdout}`.trim();
          throw new Error(msg || `genba pr view exited ${res.code}`);
        }
        const parsed = parseJson(res.stdout);
        if (!parsed || !parsed.pr) {
          throw new Error('Failed to parse genba pr view --json output');
        }
        this.prPreview.data = parsed;
        this.prPreview.prUrl = parsed.pr.url ?? this.prPreview.prUrl;
      } catch (err) {
        if (this.prPreview && this.prPreview.slug === slug) {
          this.prPreview.error =
            err instanceof Error ? err.message : String(err);
        }
      } finally {
        if (this.prPreview && this.prPreview.slug === slug) {
          this.prPreview.loading = false;
        }
        taskCx.notify();
      }
    });
  }

  closePrPreview(cx) {
    this.prPreview = null;
    cx.notify();
  }

  setPreviewMergeMethod(method, cx) {
    if (!this.prPreview) return;
    this.prPreview.mergeMethod = method;
    this.prPreview.confirmingMerge = false;
    cx.notify();
  }

  cancelPreviewMerge(cx) {
    if (!this.prPreview) return;
    this.prPreview.confirmingMerge = false;
    cx.notify();
  }

  triggerPreviewMerge(cx) {
    if (!this.prPreview || this.busy) return;
    if (!this.prPreview.confirmingMerge) {
      this.prPreview.confirmingMerge = true;
      this.prPreview.error = null;
      cx.notify();
      return;
    }
    const { slug, mergeMethod } = this.prPreview;
    this.busy = `Merge ${slug}`;
    this.prPreview.confirmingMerge = false;
    this.prPreview.error = null;
    this.prPreview.notice = null;
    cx.notify();
    cx.spawn(async (taskCx) => {
      try {
        const res = await this.runGenba(
          ['pr', 'merge', slug, '--method', mergeMethod, '--json'],
          30000,
        );
        if (res.code !== 0) {
          const msg = `${res.stderr}${res.stdout}`.trim();
          throw new Error(msg || `Merge failed (exit ${res.code})`);
        }
        this.busy = null;
        this.notice = `Merged ${slug} (${mergeMethod})`;
        this.prPreview = null;
        this.refresh(taskCx);
      } catch (err) {
        this.busy = null;
        if (this.prPreview && this.prPreview.slug === slug) {
          this.prPreview.error =
            err instanceof Error ? err.message : String(err);
        } else {
          this.error = err instanceof Error ? err.message : String(err);
        }
        taskCx.notify();
      }
    });
  }

  triggerPreviewRebase(cx) {
    if (!this.prPreview || this.busy) return;
    const { slug } = this.prPreview;
    this.busy = `Rebase ${slug}`;
    this.prPreview.error = null;
    this.prPreview.notice = null;
    this.prPreview.confirmingMerge = false;
    cx.notify();
    cx.spawn(async (taskCx) => {
      try {
        const res = await this.runGenba(['rebase', slug, '--json'], 60000);
        const parsed = parseJson(res.stdout);
        const entry = Array.isArray(parsed?.entries) ? parsed.entries[0] : null;
        if (res.code !== 0) {
          const msg =
            entry?.reason ??
            (`${res.stderr}${res.stdout}`.trim() ||
              `Rebase failed (exit ${res.code})`);
          throw new Error(msg);
        }
        this.busy = null;
        if (this.prPreview && this.prPreview.slug === slug) {
          this.prPreview.notice = entry?.status
            ? `Rebase: ${entry.status}${entry.reason ? ` (${entry.reason})` : ''}`
            : 'Rebase complete';
          this.loadPrPreview(slug, taskCx);
        }
        this.refresh(taskCx);
      } catch (err) {
        this.busy = null;
        if (this.prPreview && this.prPreview.slug === slug) {
          this.prPreview.error =
            err instanceof Error ? err.message : String(err);
        } else {
          this.error = err instanceof Error ? err.message : String(err);
        }
        taskCx.notify();
      }
    });
  }

  openPreviewUrl(url, cx) {
    if (!isSafeHttpUrl(url)) return;
    cx.spawn(async (taskCx) => {
      try {
        const res = await exec(
          'sh',
          [
            '-c',
            'command -v xdg-open >/dev/null && xdg-open "$1" || open "$1"',
            '_',
            url,
          ],
          { timeout: 5000 },
        );
        if (res.code !== 0 && this.prPreview) {
          const msg = `${res.stderr}${res.stdout}`.trim();
          this.prPreview.error = msg || `Failed to open URL (exit ${res.code})`;
          taskCx.notify();
        }
      } catch (err) {
        if (this.prPreview) {
          this.prPreview.error =
            err instanceof Error ? err.message : String(err);
          taskCx.notify();
        }
      }
    });
  }
  button(id, label, p, onClick, opts = {}) {
    const active = Boolean(opts.active);
    const disabled = Boolean(opts.disabled);
    const danger = Boolean(opts.danger);
    const bg = active ? p.kinSoft : danger ? p.shuSoft : p.buttonBg;
    const border = active ? p.kin : danger ? p.shuBorder : p.border;
    const fg = disabled ? p.dim : danger ? p.shu : active ? p.kin : p.muted;
    return div()
      .id(id)
      .px(9)
      .py(4)
      .rounded(3)
      .border_1()
      .border_color(border)
      .bg(bg)
      .text_size(11.5)
      .text_color(fg)
      .when(!disabled, (el) =>
        el
          .cursor_pointer()
          .hover((s) =>
            s
              .bg(p.buttonHover)
              .border_color(danger ? p.shu : p.kin)
              .text_color(danger ? p.shu : p.ink),
          )
          .on_click(onClick),
      )
      .child(label);
  }

  renderRail(p) {
    const cells = this.queue?.cells ?? [];
    const hasBlocked = this.incidents.length > 0;
    const hasRunning = (this.queue?.orders ?? []).some(
      (o) => o.status === 'running',
    );
    const lanternColor = hasBlocked
      ? p.shu
      : hasRunning
        ? p.aizome
        : cells.length > 0
          ? p.hisui
          : p.dim;
    return v_flex()
      .w(48)
      .h_full()
      .flex_none()
      .py(14)
      .gap(14)
      .items_center()
      .bg(p.rail)
      .border_r(1)
      .border_color(p.border)
      .child(
        v_flex()
          .size(30)
          .rounded(3)
          .bg(p.shu)
          .border_1()
          .border_color(p.shuBorder)
          .items_center()
          .justify_center()
          .child(
            v_flex()
              .size(24)
              .rounded(2)
              .border_1()
              .border_color('#FAF3E666')
              .items_center()
              .justify_center()
              .text_size(10)
              .font_semibold()
              .text_color(p.sealInk)
              .child('現場'),
          ),
      )
      .child(div().w(16).h(1).bg(p.border))
      .child(
        v_flex()
          .gap(6)
          .items_center()
          .text_size(10.5)
          .text_color(p.kinMuted)
          .children(['G', 'E', 'N', 'B', 'A'].map((ch) => div().child(ch))),
      )
      .child(div().flex_1())
      .child(
        v_flex()
          .gap(4)
          .items_center()
          .tooltip(
            hasBlocked
              ? 'Andon: incident open'
              : hasRunning
                ? 'Active production'
                : 'Floor ready',
          )
          .child(div().size(8).rounded(4).bg(lanternColor))
          .child(div().text_size(9).text_color(p.dim).child('andon')),
      )
      .child(div().w(16).h(1).bg(p.border))
      .child(
        svg('mods/genba-dashboard/art/torii-mon.svg')
          .size(22)
          .text_color(p.kinMuted),
      );
  }

  renderHeader(p) {
    const { machine } = this.target();
    const cells = this.queue?.cells ?? [];
    const cellCount = this.queue?.desired ?? cells.length;
    const busyLabel = this.busy
      ? `${this.busy}...`
      : this.loading
        ? 'Loading...'
        : null;
    return v_flex()
      .w_full()
      .flex_none()
      .bg(p.header)
      .child(
        h_flex()
          .w_full()
          .px(20)
          .py(13)
          .gap(12)
          .items_center()
          .child(
            v_flex()
              .gap(1)
              .child(
                h_flex()
                  .gap(8)
                  .items_baseline()
                  .child(
                    div()
                      .text_size(16)
                      .font_semibold()
                      .text_color(p.ink)
                      .child('GENBA'),
                  )
                  .child(div().text_size(11).text_color(p.kin).child('Floor')),
              )
              .child(
                h_flex()
                  .gap(8)
                  .items_center()
                  .child(
                    div()
                      .text_size(11)
                      .text_color(p.muted)
                      .child(machine ?? 'This computer'),
                  )
                  .when(Boolean(this.version), (el) =>
                    el.child(
                      div()
                        .text_size(10.5)
                        .text_color(p.dim)
                        .child(`· ${this.version.split(' ')[0]}`),
                    ),
                  )
                  .when(Boolean(busyLabel), (el) =>
                    el.child(
                      div().text_size(10.5).text_color(p.kin).child(busyLabel),
                    ),
                  ),
              ),
          )
          .child(div().flex_1())
          .child(
            h_flex()
              .px(8)
              .py(3)
              .gap(6)
              .items_center()
              .rounded(3)
              .border_1()
              .border_color(p.border)
              .bg(p.inset)
              .child(div().text_size(10.5).text_color(p.dim).child('Cells'))
              .child(
                this.button(
                  'scale-down',
                  '−',
                  p,
                  (_e, cx) => {
                    const next = Math.max(0, cellCount - 1);
                    this.act('Scale', ['scale', String(next)], cx);
                  },
                  { disabled: cellCount === 0 || Boolean(this.busy) },
                ),
              )
              .child(
                div()
                  .min_w(20)
                  .text_size(12.5)
                  .font_semibold()
                  .text_color(p.ink)
                  .child(String(cellCount)),
              )
              .child(
                this.button(
                  'scale-up',
                  '+',
                  p,
                  (_e, cx) => {
                    this.act('Scale', ['scale', String(cellCount + 1)], cx);
                  },
                  { disabled: Boolean(this.busy) },
                ),
              ),
          )
          .child(
            this.button(
              'genba-new-order',
              '+ New Order',
              p,
              (_e, cx) => this.openNewOrder(cx),
              { active: true, disabled: Boolean(this.busy) },
            ),
          )
          .child(
            this.button(
              'genba-pull',
              'Pull',
              p,
              (_e, cx) => this.pullRepo(cx),
              {
                disabled: Boolean(this.busy),
              },
            ),
          )
          .child(
            this.button(
              'genba-sync',
              'Sync',
              p,
              (_e, cx) => this.act('Sync', ['sync', '--json'], cx),
              { disabled: Boolean(this.busy) },
            ),
          )
          .child(
            this.button(
              'genba-rebase',
              'Rebase',
              p,
              (_e, cx) =>
                this.act('Rebase', ['rebase', '--json'], cx, {
                  timeout: REBASE_TIMEOUT_MS,
                  formatNotice: summarizeRebase,
                }),
              { disabled: Boolean(this.busy) },
            ),
          )
          .child(
            this.confirmButton(
              'genba-clean',
              'clean',
              'Clean',
              'Confirm clean?',
              p,
              (cx) => this.act('Clean', ['clean', '--json'], cx),
              { disabled: Boolean(this.busy) },
            ),
          )
          .child(
            this.queue === null
              ? this.button(
                  'genba-start',
                  'Start',
                  p,
                  (_e, cx) => this.act('Start', ['start'], cx),
                  { disabled: Boolean(this.busy), active: true },
                )
              : this.confirmButton(
                  'genba-stop',
                  'stop',
                  'Stop',
                  'Confirm stop?',
                  p,
                  (cx) => this.act('Stop', ['stop'], cx),
                  { disabled: Boolean(this.busy), danger: true },
                ),
          )
          .child(
            this.button(
              'genba-refresh',
              'Refresh',
              p,
              (_e, cx) => {
                this.confirmKey = null;
                this.refresh(cx);
              },
              { disabled: Boolean(this.busy) },
            ),
          ),
      )
      .child(
        h_flex()
          .w_full()
          .h(8)
          .overflow_hidden()
          .child(
            svg('mods/genba-dashboard/art/kumiko.svg')
              .w_full()
              .h(8)
              .text_color(p.border),
          ),
      );
  }

  renderTabs(p) {
    const orderCount = this.queue?.orders?.length ?? 0;
    const readyCount = (this.inbox?.files ?? []).filter(
      (f) => f.state === 'ready',
    ).length;
    const incCount = this.incidents.length;
    return h_flex()
      .w_full()
      .flex_none()
      .px(20)
      .gap(16)
      .items_center()
      .bg(p.header)
      .border_b(1)
      .border_color(p.border)
      .children(
        TABS.map((item) => {
          const badge =
            item.id === 'queue'
              ? orderCount
              : item.id === 'inbox'
                ? readyCount
                : item.id === 'incidents'
                  ? incCount
                  : null;
          const active = this.tab === item.id;
          const alert = item.id === 'incidents' && incCount > 0;
          const lineColor = active ? (alert ? p.shu : p.kin) : '#00000000';
          return h_flex()
            .id(`tab-${item.id}`)
            .py(10)
            .gap(6)
            .items_center()
            .border_b(2)
            .border_color(lineColor)
            .cursor_pointer()
            .text_size(12)
            .text_color(alert ? p.shu : active ? p.ink : p.muted)
            .hover((s) => s.text_color(alert ? p.shu : p.ink))
            .on_click((_e, cx) => {
              this.tab = item.id;
              this.confirmKey = null;
              cx.notify();
            })
            .child(div().font_medium().child(item.label))
            .when(badge !== null, (el) =>
              el.child(
                div()
                  .px(5)
                  .py(1)
                  .rounded(2)
                  .bg(alert ? p.shuSoft : p.inset)
                  .border_1()
                  .border_color(alert ? p.shuBorder : p.border)
                  .text_size(10)
                  .text_color(alert ? p.shu : p.muted)
                  .child(String(badge)),
              ),
            );
        }),
      )
      .child(div().flex_1())
      .when(Boolean(this.notice), (el) =>
        el.child(
          div()
            .px(8)
            .py(2)
            .rounded(3)
            .bg(p.hisuiSoft)
            .border_1()
            .border_color(p.hisui)
            .text_size(10.5)
            .text_color(p.hisui)
            .child(this.notice),
        ),
      );
  }

  renderQueue(p) {
    const orders = this.queue?.orders ?? [];
    const filtered = (
      this.filter === 'all'
        ? orders
        : orders.filter((o) => o.status === this.filter)
    )
      .slice()
      .reverse();
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const page = Math.min(this.page, totalPages - 1);
    if (page !== this.page) this.page = page;
    const start = page * PAGE_SIZE;
    const pageItems = filtered.slice(start, start + PAGE_SIZE);
    const cells = this.queue?.cells ?? [];
    return v_flex()
      .flex_1()
      .min_h(0)
      .px(20)
      .py(16)
      .gap(12)
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .flex_wrap()
          .children(
            STATUS_FILTERS.map((status) => {
              const count =
                status === 'all'
                  ? orders.length
                  : orders.filter((o) => o.status === status).length;
              const text = `${status} (${count})`;
              return this.button(
                `filter-${status}`,
                text,
                p,
                (_e, cx) => {
                  this.filter = status;
                  this.page = 0;
                  this.selectedSlug = null;
                  cx.notify();
                },
                { active: this.filter === status },
              );
            }),
          ),
      )
      .when(cells.length > 0, (el) =>
        el.child(
          h_flex()
            .gap(8)
            .flex_wrap()
            .children(
              cells.map((cell) => {
                const space = this.spaceForCell(cell.cellId);
                return h_flex()
                  .id(`cell-${cell.cellId}`)
                  .px(10)
                  .py(5)
                  .gap(7)
                  .items_center()
                  .rounded(3)
                  .border_1()
                  .border_color(p.border)
                  .bg(p.panel)
                  .text_size(11.5)
                  .when(Boolean(space), (el) =>
                    el
                      .cursor_pointer()
                      .tooltip(`Jump to ${cell.cellId}`)
                      .hover((s) => s.bg(p.panelHover).border_color(p.kin))
                      .on_click(() => run('space.select', { id: space.id })),
                  )
                  .child(
                    div()
                      .size(6)
                      .rounded(3)
                      .bg(
                        cell.state === 'draining'
                          ? p.kin
                          : cell.state === 'idle'
                            ? p.hisui
                            : p.aizome,
                      ),
                  )
                  .child(
                    div().font_medium().text_color(p.ink).child(cell.cellId),
                  )
                  .child(
                    div()
                      .text_size(10.5)
                      .text_color(p.dim)
                      .child(cell.state ?? 'unknown'),
                  );
              }),
            ),
        ),
      )
      .child(
        v_flex()
          .flex_1()
          .min_h(0)
          .gap(7)
          .overflow_y_scroll()
          .when(filtered.length === 0, (el) =>
            el.child(
              div()
                .p(24)
                .rounded(4)
                .border_1()
                .border_color(p.border)
                .bg(p.panel)
                .text_size(12.5)
                .text_color(p.dim)
                .child(
                  this.filter === 'all'
                    ? 'No orders in queue.'
                    : `No orders with status "${this.filter}".`,
                ),
            ),
          )
          .children(pageItems.map((order) => this.renderOrderRow(order, p))),
      )
      .when(total > 0, (el) =>
        el.child(
          h_flex()
            .w_full()
            .flex_none()
            .pt(6)
            .gap(8)
            .items_center()
            .border_t(1)
            .border_color(p.border)
            .child(
              div()
                .text_size(11)
                .text_color(p.dim)
                .child(
                  `Showing ${start + 1}-${Math.min(start + PAGE_SIZE, total)} of ${total}`,
                ),
            )
            .child(div().flex_1())
            .child(
              this.button(
                'page-prev',
                'Prev',
                p,
                (_e, cx) => {
                  this.page = Math.max(0, page - 1);
                  this.selectedSlug = null;
                  cx.notify();
                },
                { disabled: page <= 0 },
              ),
            )
            .child(
              div()
                .px(8)
                .text_size(11)
                .text_color(p.muted)
                .child(`Page ${page + 1} / ${totalPages}`),
            )
            .child(
              this.button(
                'page-next',
                'Next',
                p,
                (_e, cx) => {
                  this.page = Math.min(totalPages - 1, page + 1);
                  this.selectedSlug = null;
                  cx.notify();
                },
                { disabled: page >= totalPages - 1 },
              ),
            ),
        ),
      );
  }

  renderOrderRow(order, p) {
    const selected = this.selectedSlug === order.slug;
    const tone = statusTone(p, order.status);
    const check = this.checksBySlug[order.slug] ?? null;
    const checkTone = check ? statusTone(p, check.state) : null;
    const detail = selected ? (this.orderDetails[order.slug] ?? null) : null;
    const steps = Array.isArray(detail?.steps) ? detail.steps : [];
    const waitingOn = detail?.waitingOn ?? order.waitingOn ?? null;
    const canCancel =
      order.status === 'queued' ||
      order.status === 'running' ||
      order.status === 'blocked';
    const canRebase = order.status === 'delivered' && Boolean(order.prNumber);
    const canPreview =
      Boolean(order.prNumber) &&
      (order.status === 'delivered' || order.status === 'blocked');
    return v_flex()
      .w_full()
      .flex_none()
      .rounded(4)
      .border_1()
      .border_color(selected ? p.kin : p.border)
      .bg(selected ? p.panelSelected : p.panel)
      .overflow_hidden()
      .child(
        h_flex()
          .id(`order-${order.slug}`)
          .w_full()
          .items_center()
          .cursor_pointer()
          .hover((s) => s.bg(p.panelHover))
          .on_click((_e, cx) => {
            this.selectedSlug = selected ? null : order.slug;
            this.confirmKey = null;
            if (this.selectedSlug) {
              this.loadOrderDetail(this.selectedSlug, cx);
            } else {
              cx.notify();
            }
          })
          .child(div().w(3).h(38).flex_none().bg(tone.fg))
          .child(
            h_flex()
              .flex_1()
              .min_w(0)
              .px(12)
              .py(9)
              .gap(10)
              .items_center()
              .child(
                div()
                  .w(104)
                  .flex_none()
                  .px(6)
                  .py(2)
                  .rounded(2)
                  .bg(tone.bg)
                  .text_size(10.5)
                  .text_color(tone.fg)
                  .child(statusLabelOf(order.status)),
              )
              .child(
                div()
                  .w(210)
                  .flex_none()
                  .truncate()
                  .text_size(12)
                  .font_medium()
                  .text_color(p.ink)
                  .child(order.slug),
              )
              .child(
                div()
                  .flex_1()
                  .min_w(0)
                  .truncate()
                  .text_size(12)
                  .text_color(p.muted)
                  .child(order.title ?? ''),
              )
              .when(Boolean(check), (el) =>
                el.child(
                  div()
                    .px(6)
                    .py(1)
                    .rounded(2)
                    .bg(checkTone.bg)
                    .text_size(10)
                    .text_color(checkTone.fg)
                    .child(`CI: ${check.state}`),
                ),
              )
              .child(
                div()
                  .px(6)
                  .py(1)
                  .rounded(2)
                  .border_1()
                  .border_color(p.border)
                  .bg(p.inset)
                  .text_size(10)
                  .text_color(p.dim)
                  .child(order.line ?? ''),
              )
              .when(Boolean(order.prNumber), (el) =>
                el.child(
                  div()
                    .text_size(11)
                    .font_medium()
                    .text_color(p.kin)
                    .child(`#${order.prNumber}`),
                ),
              )
              .when(canPreview, (el) =>
                el.child(
                  this.button(
                    `row-preview-pr-${order.slug}`,
                    'Preview PR',
                    p,
                    (_e, cx) => {
                      cx.stop_propagation();
                      this.openPrPreview(order, cx);
                    },
                  ),
                ),
              ),
          ),
      )
      .when(selected, (el) =>
        el.child(
          v_flex()
            .px(16)
            .pb(14)
            .pt(10)
            .gap(10)
            .border_t(1)
            .border_color(p.border)
            .child(
              h_flex()
                .gap(10)
                .items_center()
                .flex_wrap()
                .child(
                  div()
                    .text_size(11)
                    .text_color(p.dim)
                    .child(`Priority: ${order.priority ?? 'medium'}`),
                )
                .when(Boolean(waitingOn), (row) =>
                  row.child(
                    div()
                      .px(6)
                      .py(1)
                      .rounded(2)
                      .bg(p.kinSoft)
                      .text_size(10.5)
                      .text_color(p.kin)
                      .child(
                        `waiting on ${waitingOn.slug} (${waitingOn.status})`,
                      ),
                  ),
                )
                .when(Boolean(order.prUrl), (row) =>
                  row.child(
                    div()
                      .id(`pr-url-${order.slug}`)
                      .text_size(11)
                      .text_color(p.kin)
                      .cursor_pointer()
                      .hover((s) => s.text_color(p.ink))
                      .on_click(() => this.openUrl(order.prUrl))
                      .child(order.prUrl),
                  ),
                )
                .child(div().flex_1())
                .when(canPreview, (row) =>
                  row.child(
                    this.button(
                      `preview-pr-${order.slug}`,
                      'Preview PR',
                      p,
                      (_e, cx) => this.openPrPreview(order, cx),
                    ),
                  ),
                )
                .when(canRebase, (row) =>
                  row.child(
                    this.button(
                      `rebase-${order.slug}`,
                      'Rebase',
                      p,
                      (_e, cx) =>
                        this.act(
                          `Rebase ${order.slug}`,
                          ['rebase', order.slug, '--json'],
                          cx,
                          {
                            timeout: REBASE_TIMEOUT_MS,
                            formatNotice: summarizeRebase,
                          },
                        ),
                      { disabled: Boolean(this.busy) },
                    ),
                  ),
                )
                .when(canCancel, (row) =>
                  row.child(
                    this.confirmButton(
                      `cancel-${order.slug}`,
                      `cancel:${order.slug}`,
                      'Cancel order',
                      'Confirm cancel?',
                      p,
                      (cx) =>
                        this.act(
                          `Cancel ${order.slug}`,
                          ['order', 'cancel', order.slug],
                          cx,
                        ),
                      { danger: true, disabled: Boolean(this.busy) },
                    ),
                  ),
                ),
            )
            .when(
              steps.length > 0 || this.loadingDetailSlug === order.slug,
              (box) =>
                box.child(
                  h_flex()
                    .gap(6)
                    .flex_wrap()
                    .items_center()
                    .when(
                      steps.length === 0 &&
                        this.loadingDetailSlug === order.slug,
                      (row) =>
                        row.child(
                          div()
                            .text_size(10.5)
                            .text_color(p.dim)
                            .child('Loading steps...'),
                        ),
                    )
                    .children(
                      steps.map((step) => {
                        const sTone = statusTone(p, step.status);
                        return h_flex()
                          .px(7)
                          .py(2)
                          .gap(5)
                          .items_center()
                          .rounded(2)
                          .border_1()
                          .border_color(p.border)
                          .bg(p.inset)
                          .text_size(10.5)
                          .child(div().size(6).rounded(3).bg(sTone.fg))
                          .child(
                            div()
                              .text_color(p.ink)
                              .child(step.stationId ?? 'step'),
                          )
                          .child(
                            div()
                              .text_color(p.dim)
                              .child(
                                `${step.status} (${step.attemptsUsed ?? 0}/${step.maxAttempts ?? 0})`,
                              ),
                          );
                      }),
                    ),
                ),
            )
            .child(
              div()
                .max_h(220)
                .overflow_y_scroll()
                .p(12)
                .rounded(3)
                .border_1()
                .border_color(p.border)
                .bg(p.inset)
                .text_size(11.5)
                .text_color(p.muted)
                .child((order.body ?? '').slice(0, 1800) || '(no body)'),
            ),
        ),
      );
  }

  renderInbox(p) {
    const files = sortInboxFiles(this.inbox?.files);
    const readyFiles = files.filter((f) => f.state === 'ready');
    const selected =
      files.find((f) => f.path === this.selectedInboxPath) ?? null;
    return v_flex()
      .flex_1()
      .min_h(0)
      .px(20)
      .py(16)
      .gap(12)
      .child(
        h_flex()
          .gap(8)
          .items_center()
          .child(
            div()
              .text_size(11.5)
              .text_color(p.muted)
              .child(
                this.inbox
                  ? `${readyFiles.length} ready · ${files.length} files`
                  : 'Inbox unavailable',
              ),
          )
          .child(div().flex_1())
          .child(
            this.button(
              'inbox-pull',
              'Pull',
              p,
              (_e, cx) => this.pullRepo(cx),
              { disabled: Boolean(this.busy) },
            ),
          )
          .child(
            this.button(
              'inbox-add-all',
              'Add all ready',
              p,
              (_e, cx) =>
                this.act(
                  'Add all ready',
                  ['orders', 'import', ...readyFiles.map((f) => f.path)],
                  cx,
                ),
              {
                active: readyFiles.length > 0,
                disabled: readyFiles.length === 0 || Boolean(this.busy),
              },
            ),
          ),
      )
      .when(files.length === 0, (el) =>
        el.child(
          div()
            .p(24)
            .rounded(4)
            .border_1()
            .border_color(p.border)
            .bg(p.panel)
            .text_size(12.5)
            .text_color(p.dim)
            .child(
              this.inbox
                ? 'No order files found in orders/.'
                : 'Unable to load genba orders inbox --json.',
            ),
        ),
      )
      .when(files.length > 0, (el) =>
        el.child(
          h_flex()
            .flex_1()
            .min_h(0)
            .gap(12)
            .child(
              v_flex()
                .flex_1()
                .min_w(0)
                .min_h(0)
                .gap(7)
                .overflow_y_scroll()
                .children(files.map((file) => this.renderInboxRow(file, p))),
            )
            .child(this.renderInboxPreview(selected, p)),
        ),
      );
  }

  renderInboxRow(file, p) {
    const selected = this.selectedInboxPath === file.path;
    const tone = inboxTone(p, file.state);
    return h_flex()
      .id(`inbox-${file.slug}`)
      .w_full()
      .flex_none()
      .rounded(4)
      .border_1()
      .border_color(selected ? p.kin : p.border)
      .bg(selected ? p.panelSelected : p.panel)
      .overflow_hidden()
      .items_center()
      .cursor_pointer()
      .hover((s) => s.bg(p.panelHover))
      .on_click((_e, cx) => {
        this.selectedInboxPath = file.path;
        cx.notify();
      })
      .child(div().w(3).h(40).flex_none().bg(tone.fg))
      .child(
        h_flex()
          .flex_1()
          .min_w(0)
          .px(12)
          .py(8)
          .gap(8)
          .items_center()
          .child(
            div()
              .w(78)
              .flex_none()
              .px(6)
              .py(2)
              .rounded(2)
              .bg(tone.bg)
              .text_size(10)
              .text_color(tone.fg)
              .child(file.state),
          )
          .child(
            v_flex()
              .flex_1()
              .min_w(0)
              .gap(1)
              .child(
                div()
                  .truncate()
                  .text_size(12)
                  .font_medium()
                  .text_color(p.ink)
                  .child(file.slug),
              )
              .child(
                div()
                  .truncate()
                  .text_size(10.5)
                  .text_color(file.error ? p.shu : p.dim)
                  .child(file.error ?? file.title ?? file.path),
              ),
          )
          .when(Boolean(file.line), (el) =>
            el.child(
              div()
                .px(6)
                .py(1)
                .rounded(2)
                .border_1()
                .border_color(p.border)
                .bg(p.inset)
                .text_size(10)
                .text_color(p.dim)
                .child(file.line),
            ),
          )
          .when(file.state === 'ready', (el) =>
            el.child(
              this.button(
                `inbox-add-${file.slug}`,
                'Add',
                p,
                (e, cx) => {
                  e?.stop_propagation?.();
                  cx.stop_propagation?.();
                  this.act(
                    `Add ${file.slug}`,
                    ['orders', 'import', file.path],
                    cx,
                  );
                },
                { active: true, disabled: Boolean(this.busy) },
              ),
            ),
          ),
      );
  }

  renderInboxPreview(file, p) {
    if (!file) {
      return v_flex()
        .w(360)
        .flex_none()
        .h_full()
        .p(16)
        .rounded(4)
        .border_1()
        .border_color(p.border)
        .bg(p.panel)
        .child(
          div()
            .text_size(12)
            .text_color(p.dim)
            .child('Select an inbox file to preview.'),
        );
    }
    const tone = inboxTone(p, file.state);
    return v_flex()
      .w(360)
      .flex_none()
      .h_full()
      .min_h(0)
      .p(14)
      .gap(10)
      .rounded(4)
      .border_1()
      .border_color(p.border)
      .bg(p.panel)
      .child(
        h_flex()
          .gap(8)
          .items_center()
          .child(
            div()
              .px(6)
              .py(2)
              .rounded(2)
              .bg(tone.bg)
              .text_size(10)
              .text_color(tone.fg)
              .child(file.state),
          )
          .child(
            div()
              .flex_1()
              .truncate()
              .text_size(12.5)
              .font_semibold()
              .text_color(p.ink)
              .child(file.slug),
          )
          .when(file.state === 'ready', (el) =>
            el.child(
              this.button(
                'inbox-preview-add',
                'Add',
                p,
                (_e, cx) =>
                  this.act(
                    `Add ${file.slug}`,
                    ['orders', 'import', file.path],
                    cx,
                  ),
                { active: true, disabled: Boolean(this.busy) },
              ),
            ),
          ),
      )
      .child(
        v_flex()
          .gap(4)
          .p(10)
          .rounded(3)
          .border_1()
          .border_color(p.border)
          .bg(p.inset)
          .text_size(11)
          .child(
            h_flex()
              .gap(8)
              .child(div().w(68).text_color(p.dim).child('slug'))
              .child(div().flex_1().text_color(p.ink).child(file.slug)),
          )
          .child(
            h_flex()
              .gap(8)
              .child(div().w(68).text_color(p.dim).child('line'))
              .child(
                div()
                  .flex_1()
                  .text_color(p.muted)
                  .child(file.line ?? '-'),
              ),
          )
          .child(
            h_flex()
              .gap(8)
              .child(div().w(68).text_color(p.dim).child('priority'))
              .child(
                div()
                  .flex_1()
                  .text_color(p.muted)
                  .child(file.priority ?? '-'),
              ),
          )
          .child(
            h_flex()
              .gap(8)
              .child(div().w(68).text_color(p.dim).child('parentSlug'))
              .child(
                div()
                  .flex_1()
                  .text_color(p.muted)
                  .child(file.parentSlug ?? '-'),
              ),
          )
          .when(Boolean(file.error), (el) =>
            el.child(
              h_flex()
                .gap(8)
                .child(div().w(68).text_color(p.shu).child('error'))
                .child(div().flex_1().text_color(p.shu).child(file.error)),
            ),
          ),
      )
      .child(
        div()
          .flex_1()
          .min_h(0)
          .overflow_y_scroll()
          .p(12)
          .rounded(3)
          .border_1()
          .border_color(p.border)
          .bg(p.inset)
          .text_size(11.5)
          .text_color(p.muted)
          .child(file.body || '(no body)'),
      );
  }

  renderTextField(id, label, field, placeholder, p, opts = {}) {
    const focused = this.newOrderField === field;
    const value = this.newOrderDraft[field] ?? '';
    const multiline = Boolean(opts.multiline);
    return v_flex()
      .gap(4)
      .child(div().text_size(11).text_color(p.muted).child(label))
      .child(
        div()
          .id(id)
          .w_full()
          .when(multiline, (el) => el.h(120).overflow_y_scroll())
          .px(10)
          .py(7)
          .rounded(3)
          .border_1()
          .border_color(focused ? p.kin : p.border)
          .bg(p.inset)
          .cursor_pointer()
          .text_size(12)
          .text_color(value ? p.ink : p.dim)
          .on_click((_e, cx) => {
            this.newOrderField = field;
            this.modalFocus?.focus?.();
            cx.notify();
          })
          .child(
            value
              ? `${value}${focused ? '|' : ''}`
              : `${placeholder}${focused ? '|' : ''}`,
          ),
      );
  }

  renderNewOrderModal(p) {
    const lines = this.inbox?.lines ?? [];
    const knownOrders = this.queue?.orders ?? [];
    const derivedSlug = slugifyTitle(this.newOrderDraft.title.trim());
    const activeLine = this.newOrderDraft.line || lines[0] || '';
    return div()
      .id('new-order-backdrop')
      .absolute()
      .top(0)
      .left(0)
      .size_full()
      .bg('#00000099')
      .flex()
      .items_center()
      .justify_center()
      .child(
        v_flex()
          .id('new-order-modal')
          .when(Boolean(this.modalFocus), (el) =>
            el.track_focus(this.modalFocus),
          )
          .on_key_down((e, cx) => this.handleModalKey(e, cx))
          .w(620)
          .max_h(640)
          .p(18)
          .gap(12)
          .rounded(5)
          .border_1()
          .border_color(p.borderStrong)
          .bg(p.panelSelected)
          .overflow_y_scroll()
          .child(
            h_flex()
              .items_center()
              .child(
                div()
                  .text_size(14)
                  .font_semibold()
                  .text_color(p.ink)
                  .child('New Order'),
              )
              .child(div().flex_1())
              .child(
                this.button('modal-close', 'Close', p, (_e, cx) =>
                  this.closeNewOrder(cx),
                ),
              ),
          )
          .child(
            this.renderTextField(
              'field-title',
              'Title *',
              'title',
              'Short single-line title',
              p,
            ),
          )
          .child(
            this.renderTextField(
              'field-slug',
              'Slug (optional)',
              'slug',
              derivedSlug || 'auto-from-title',
              p,
            ),
          )
          .child(
            v_flex()
              .gap(4)
              .child(div().text_size(11).text_color(p.muted).child('Line *'))
              .child(
                h_flex()
                  .gap(6)
                  .flex_wrap()
                  .when(lines.length === 0, (el) =>
                    el.child(
                      div()
                        .text_size(11)
                        .text_color(p.shu)
                        .child('No lines found from inbox.'),
                    ),
                  )
                  .children(
                    lines.map((line) =>
                      this.button(
                        `line-${line}`,
                        line,
                        p,
                        (_e, cx) => {
                          this.newOrderDraft.line = line;
                          this.newOrderError = null;
                          cx.notify();
                        },
                        { active: activeLine === line },
                      ),
                    ),
                  ),
              ),
          )
          .child(
            v_flex()
              .gap(4)
              .child(div().text_size(11).text_color(p.muted).child('Priority'))
              .child(
                h_flex()
                  .gap(6)
                  .flex_wrap()
                  .children(
                    ORDER_PRIORITIES.map((priority) =>
                      this.button(
                        `priority-${priority}`,
                        priority,
                        p,
                        (_e, cx) => {
                          this.newOrderDraft.priority = priority;
                          cx.notify();
                        },
                        { active: this.newOrderDraft.priority === priority },
                      ),
                    ),
                  ),
              ),
          )
          .child(
            v_flex()
              .gap(4)
              .child(
                div()
                  .text_size(11)
                  .text_color(p.muted)
                  .child('Parent (optional)'),
              )
              .child(
                h_flex()
                  .gap(6)
                  .flex_wrap()
                  .max_h(72)
                  .overflow_y_scroll()
                  .child(
                    this.button(
                      'parent-none',
                      'none',
                      p,
                      (_e, cx) => {
                        this.newOrderDraft.parent = '';
                        cx.notify();
                      },
                      { active: !this.newOrderDraft.parent },
                    ),
                  )
                  .children(
                    knownOrders.map((order) =>
                      this.button(
                        `parent-${order.slug}`,
                        order.slug,
                        p,
                        (_e, cx) => {
                          this.newOrderDraft.parent = order.slug;
                          cx.notify();
                        },
                        { active: this.newOrderDraft.parent === order.slug },
                      ),
                    ),
                  ),
              ),
          )
          .child(
            this.renderTextField(
              'field-body',
              'Body (markdown, Enter for newline)',
              'body',
              'Describe objective and acceptance criteria...',
              p,
              { multiline: true },
            ),
          )
          .when(Boolean(this.newOrderError), (el) =>
            el.child(
              div()
                .p(8)
                .rounded(3)
                .border_1()
                .border_color(p.shuBorder)
                .bg(p.shuSoft)
                .text_size(11.5)
                .text_color(p.shu)
                .child(this.newOrderError),
            ),
          )
          .child(
            h_flex()
              .gap(8)
              .items_center()
              .child(
                div()
                  .text_size(10.5)
                  .text_color(p.dim)
                  .child('Tab next field · Ctrl/Cmd+Enter submit · Esc close'),
              )
              .child(div().flex_1())
              .child(
                this.button(
                  'modal-cancel',
                  'Cancel',
                  p,
                  (_e, cx) => this.closeNewOrder(cx),
                  { disabled: this.busy === 'Create order' },
                ),
              )
              .child(
                this.button(
                  'modal-submit',
                  this.busy === 'Create order'
                    ? 'Creating...'
                    : 'Create & Queue',
                  p,
                  (_e, cx) => this.submitNewOrder(cx),
                  { active: true, disabled: Boolean(this.busy) },
                ),
              ),
          ),
      );
  }

  renderIncidents(p) {
    return v_flex()
      .flex_1()
      .min_h(0)
      .px(20)
      .py(16)
      .gap(10)
      .overflow_y_scroll()
      .when(this.incidents.length === 0, (el) =>
        el.child(
          h_flex()
            .p(24)
            .gap(10)
            .items_center()
            .rounded(4)
            .border_1()
            .border_color(p.border)
            .bg(p.panel)
            .child(div().size(8).rounded(4).bg(p.hisui))
            .child(
              div()
                .text_size(12.5)
                .text_color(p.muted)
                .child('All lines clear, no open incidents.'),
            ),
        ),
      )
      .children(
        this.incidents.map((inc) =>
          h_flex()
            .flex_none()
            .rounded(4)
            .border_1()
            .border_color(p.shuBorder)
            .bg(p.panel)
            .overflow_hidden()
            .child(div().w(4).flex_none().bg(p.shu))
            .child(
              v_flex()
                .flex_1()
                .min_w(0)
                .p(14)
                .gap(10)
                .child(
                  h_flex()
                    .gap(8)
                    .items_center()
                    .child(
                      div()
                        .px(5)
                        .py(1)
                        .rounded(2)
                        .bg(p.shu)
                        .text_size(10)
                        .font_semibold()
                        .text_color(p.sealInk)
                        .child('!'),
                    )
                    .child(
                      div()
                        .text_size(12.5)
                        .font_semibold()
                        .text_color(p.ink)
                        .child(inc.id),
                    )
                    .child(
                      div()
                        .px(6)
                        .py(1)
                        .rounded(2)
                        .bg(p.shuSoft)
                        .text_size(10.5)
                        .text_color(p.shu)
                        .child(inc.reason ?? 'incident'),
                    )
                    .child(
                      div()
                        .px(6)
                        .py(1)
                        .rounded(2)
                        .border_1()
                        .border_color(p.border)
                        .bg(p.inset)
                        .text_size(10.5)
                        .text_color(p.dim)
                        .child(`owner: ${inc.triageOwner ?? 'unknown'}`),
                    )
                    .child(div().flex_1())
                    .when(Boolean(inc.issueUrl), (row) =>
                      row.child(
                        div()
                          .id(`inc-url-${inc.id}`)
                          .text_size(11)
                          .text_color(p.kin)
                          .cursor_pointer()
                          .hover((s) => s.text_color(p.ink))
                          .on_click(() => this.openUrl(inc.issueUrl))
                          .child(inc.issueUrl),
                      ),
                    ),
                )
                .child(
                  div()
                    .text_size(11.5)
                    .text_color(p.muted)
                    .child((inc.summary ?? '').slice(0, 600)),
                )
                .when(inc.triageOwner === 'supervisor', (row) =>
                  row.child(
                    h_flex()
                      .gap(8)
                      .child(
                        this.button(
                          `inc-retry-${inc.id}`,
                          'Retry step',
                          p,
                          (_e, cx) =>
                            this.act(
                              `Retry ${inc.id}`,
                              ['incident', 'resolve', inc.id, 'retry_step'],
                              cx,
                            ),
                          { disabled: Boolean(this.busy) },
                        ),
                      )
                      .child(
                        this.confirmButton(
                          `inc-scratch-${inc.id}`,
                          `inc-scratch:${inc.id}`,
                          'Restart scratch',
                          'Confirm restart?',
                          p,
                          (cx) =>
                            this.act(
                              `Restart ${inc.id}`,
                              [
                                'incident',
                                'resolve',
                                inc.id,
                                'restart_from_scratch',
                              ],
                              cx,
                            ),
                          { disabled: Boolean(this.busy) },
                        ),
                      )
                      .child(
                        this.confirmButton(
                          `inc-cancel-${inc.id}`,
                          `inc-cancel:${inc.id}`,
                          'Cancel',
                          'Confirm cancel?',
                          p,
                          (cx) =>
                            this.act(
                              `Cancel ${inc.id}`,
                              ['incident', 'resolve', inc.id, 'cancel'],
                              cx,
                            ),
                          { danger: true, disabled: Boolean(this.busy) },
                        ),
                      ),
                  ),
                ),
            ),
        ),
      );
  }

  renderStatCard(jp, label, value, sub, accent, p) {
    return v_flex()
      .flex_1()
      .min_w(140)
      .rounded(4)
      .border_1()
      .border_color(p.border)
      .bg(p.panel)
      .overflow_hidden()
      .child(div().w_full().h(2).bg(accent))
      .child(
        v_flex()
          .p(14)
          .gap(5)
          .child(
            h_flex()
              .gap(6)
              .items_baseline()
              .child(div().text_size(10.5).text_color(accent).child(jp))
              .child(div().text_size(11).text_color(p.dim).child(label)),
          )
          .child(
            div().text_size(22).font_semibold().text_color(p.ink).child(value),
          )
          .when(Boolean(sub), (el) =>
            el.child(div().text_size(10.5).text_color(p.muted).child(sub)),
          ),
      );
  }

  renderStats(p) {
    const totals = this.stats?.totals;
    const rangeBar = h_flex()
      .gap(6)
      .items_center()
      .children(
        STATS_RANGES.map((range) =>
          this.button(
            `stats-range-${range.id}`,
            range.label,
            p,
            (_e, cx) => {
              this.statsRange = range.id;
              this.refresh(cx);
            },
            {
              active: this.statsRange === range.id,
              disabled: Boolean(this.busy),
            },
          ),
        ),
      );
    if (!totals) {
      return v_flex()
        .flex_1()
        .min_h(0)
        .px(20)
        .py(16)
        .gap(12)
        .child(rangeBar)
        .child(
          div()
            .p(24)
            .text_size(12.5)
            .text_color(p.dim)
            .child('No stats available.'),
        );
    }
    const byStatus = totals.ordersByStatus ?? {};
    const usage = totals.usage ?? {};
    return v_flex()
      .flex_1()
      .min_h(0)
      .px(20)
      .py(16)
      .gap(16)
      .overflow_y_scroll()
      .child(rangeBar)
      .child(
        h_flex()
          .gap(10)
          .flex_wrap()
          .child(
            this.renderStatCard(
              '',
              'Orders',
              String(totals.orders ?? 0),
              `${byStatus.delivered ?? 0} delivered · ${byStatus.merged ?? 0} merged`,
              p.kin,
              p,
            ),
          )
          .child(
            this.renderStatCard(
              '',
              'Jobs',
              String(totals.jobs ?? 0),
              `${totals.passedJobs ?? 0} passed · ${totals.failedJobs ?? 0} failed`,
              p.hisui,
              p,
            ),
          )
          .child(
            this.renderStatCard(
              '',
              'Retries',
              String(totals.retries ?? 0),
              `${totals.envErrorJobs ?? 0} env errors`,
              p.shu,
              p,
            ),
          )
          .child(
            this.renderStatCard(
              '',
              'Duration',
              formatDuration(totals.durationMs),
              '',
              p.aizome,
              p,
            ),
          )
          .child(
            this.renderStatCard(
              '',
              'Cost',
              formatCost(totals.costUsd),
              `${formatNumber(usage.inputTokens)} in / ${formatNumber(usage.outputTokens)} out`,
              p.kin,
              p,
            ),
          ),
      )
      .child(
        v_flex()
          .p(16)
          .gap(12)
          .rounded(4)
          .border_1()
          .border_color(p.border)
          .bg(p.panel)
          .child(
            h_flex()
              .gap(8)
              .items_baseline()
              .child(
                div()
                  .text_size(11.5)
                  .font_semibold()
                  .text_color(p.kin)
                  .child(''),
              )
              .child(
                div()
                  .text_size(12)
                  .text_color(p.muted)
                  .child('Orders by status'),
              ),
          )
          .child(
            h_flex()
              .gap(8)
              .flex_wrap()
              .children(
                STATUS_ORDER.map((status) => {
                  const tone = statusTone(p, status);
                  return h_flex()
                    .px(10)
                    .py(7)
                    .gap(8)
                    .items_center()
                    .rounded(3)
                    .border_1()
                    .border_color(p.border)
                    .bg(p.inset)
                    .child(div().w(3).h(14).rounded(1).bg(tone.fg))
                    .child(
                      div()
                        .text_size(11.5)
                        .text_color(p.muted)
                        .child(statusLabelOf(status)),
                    )
                    .child(
                      div()
                        .text_size(12.5)
                        .font_semibold()
                        .text_color(p.ink)
                        .child(String(byStatus[status] ?? 0)),
                    );
                }),
              ),
          ),
      );
  }

  render() {
    const p = paletteOf(theme());
    return div()
      .relative()
      .size_full()
      .bg(p.canvas)
      .text_color(p.ink)
      .overflow_hidden()
      .child(image(p.backdrop).absolute().top(0).left(0).size_full())
      .child(
        h_flex()
          .relative()
          .size_full()
          .child(this.renderRail(p))
          .child(
            v_flex()
              .flex_1()
              .min_w(0)
              .h_full()
              .child(this.renderHeader(p))
              .child(this.renderTabs(p))
              .when(Boolean(this.error), (el) =>
                el.child(
                  h_flex()
                    .mx(20)
                    .mt(12)
                    .p(10)
                    .gap(10)
                    .items_center()
                    .rounded(3)
                    .border_1()
                    .border_color(p.shuBorder)
                    .bg(p.panel)
                    .child(div().w(3).h(18).bg(p.shu))
                    .child(
                      div()
                        .flex_1()
                        .text_size(11.5)
                        .text_color(p.shu)
                        .child(this.error),
                    )
                    .when(this.queue === null, (row) =>
                      row.child(
                        this.button(
                          'err-start',
                          'Start Factory',
                          p,
                          (_e, cx) => this.act('Start', ['start'], cx),
                          { active: true, disabled: Boolean(this.busy) },
                        ),
                      ),
                    )
                    .child(
                      this.button('err-retry', 'Retry', p, (_e, cx) =>
                        this.refresh(cx),
                      ),
                    ),
                ),
              )
              .child(
                this.tab === 'queue'
                  ? this.renderQueue(p)
                  : this.tab === 'inbox'
                    ? this.renderInbox(p)
                    : this.tab === 'incidents'
                      ? this.renderIncidents(p)
                      : this.renderStats(p),
              ),
          ),
      )
      .when(Boolean(this.prPreview), (el) => el.child(renderPrPreview(this, p)))
      .when(this.newOrderOpen, (el) => el.child(this.renderNewOrderModal(p)));
  }
}
