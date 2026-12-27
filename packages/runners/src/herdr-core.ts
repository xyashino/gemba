import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import type { ProcessPort } from '@repo/os-kit/ports/process.port';
import type {
  AgentStatus,
  RunHandle,
  RunnerPort,
  RunSpec,
} from './runner.port.ts';
import { childEnvOf } from './child-env.ts';
import {
  createHerdrCoreRpcClient,
  type HerdrCoreRpcClient,
  type HerdrCoreRpcNotification,
  type HerdrCoreRpcTransportFactory,
} from './herdr-core-rpc.ts';

const HERDR_APP = 'herdr-app';
const POLL_MS = 200;
const FALLBACK_POLL_MS = 250;
const KILL_AFTER_MS = 5_000;
const DEFAULT_RECOVERY_GRACE_MS = 30_000;
const LOG_LINES = 500;
const LOGS_TAB = 'logs';
const RENAME_RETRY_DELAYS_MS = [100, 200, 400, 800] as const;
const RENAME_RETRY_PATTERN = /no (?:space|tab)\b/i;
const LOST_EXIT = -1;
const DEFAULT_COLS = 200;
const DEFAULT_ROWS = 120;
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
const TERMINAL_END_KINDS = new Set<string>(['finished', 'removed']);
const AGENT_STATUSES = new Set<string>([
  'working',
  'idle',
  'done',
  'blocked',
  'error',
]);

export type HerdrCoreFactKind =
  | 'created'
  | 'status'
  | 'turn'
  | 'foreground'
  | 'finished'
  | 'lost'
  | 'restarted'
  | 'removed';

export type HerdrCoreFactStatus = {
  state: string;
  kind?: string | null;
  msg?: string;
  progress?: number | null;
};

export type HerdrCoreFactPayload = {
  kind: HerdrCoreFactKind;
  address: string;
  state?: string;
  exitCode?: number | null;
  signal?: number | null;
  reason?: string | null;
  status?: HerdrCoreFactStatus;
  turn?: number;
  foreground?: string;
  seq?: number;
};

export type HerdrCoreFactEvent = {
  id: string;
  occurredAt: string;
  type: `[FACT]_HERDR_${Uppercase<HerdrCoreFactKind>}`;
  payload: HerdrCoreFactPayload;
};

export type HerdrCoreDeps = {
  process: ProcessPort;
  repoRoot: string;
  onEvent?: (event: HerdrCoreFactEvent) => void;
  signal?: AbortSignal;
  rpc?: HerdrCoreRpcClient;
  transport?: HerdrCoreRpcTransportFactory;
  requestTimeoutMs?: number;
  recoveryGraceMs?: number;
  createId?: () => string;
  now?: () => number;
};

type RunEnd = {
  kind: HerdrCoreFactKind;
  exitCode?: number | null;
};

type CoreRun = {
  address: string;
  logPath: string;
  pid?: number;
  aborted: boolean;
  recovering: boolean;
  recoveryTimer?: ReturnType<typeof setTimeout>;
  ended?: RunEnd;
  turn: number;
  lastStatus?: AgentStatus;
  lastStatusTurn?: number;
  lastStatusMsg?: string;
  onStatus?: RunSpec['onStatus'];
  waiters: Set<() => void>;
  screenSave?: Promise<void>;
  finishing?: Promise<void>;
};

const defaultCreateId = (): string => crypto.randomUUID();
const defaultNow = (): number => Date.now();

const sleep = (ms: number, signal?: AbortSignal): Promise<void> => {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
};

const isAdoptionRace = (stdout: string, stderr: string): boolean =>
  RENAME_RETRY_PATTERN.test(`${stdout}\n${stderr}`);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const numberOrNull = (value: unknown): number | null | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value === null) return null;
  return undefined;
};

const stringOrNull = (value: unknown): string | null | undefined => {
  if (typeof value === 'string') return value;
  if (value === null) return null;
  return undefined;
};

const isFactKind = (value: unknown): value is HerdrCoreFactKind =>
  typeof value === 'string' && EVENT_KINDS.has(value);

const isAgentStatus = (value: unknown): value is AgentStatus =>
  typeof value === 'string' && AGENT_STATUSES.has(value);

const agentStatusOf = (
  value: unknown,
): { status: AgentStatus; msg?: string } | undefined => {
  if (isAgentStatus(value)) return { status: value };
  if (!isRecord(value)) return undefined;
  const raw = value['state'] ?? value['status'];
  if (!isAgentStatus(raw)) return undefined;
  const msg = typeof value['msg'] === 'string' ? value['msg'] : undefined;
  return msg !== undefined ? { status: raw, msg } : { status: raw };
};

const clearRecoveryTimer = (run: CoreRun): void => {
  if (run.recoveryTimer !== undefined) {
    clearTimeout(run.recoveryTimer);
    run.recoveryTimer = undefined;
  }
};

const wakeRun = (run: CoreRun): void => {
  for (const resolve of run.waiters) resolve();
  run.waiters.clear();
};

const waitForSignal = (run: CoreRun, timeoutMs?: number): Promise<void> =>
  new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (): void => {
      if (timer !== undefined) clearTimeout(timer);
      run.waiters.delete(done);
      resolve();
    };
    run.waiters.add(done);
    if (timeoutMs !== undefined) {
      timer = setTimeout(done, timeoutMs);
    }
  });

const recordStatus = (
  run: CoreRun,
  status: AgentStatus,
  msg?: string,
): void => {
  if (run.aborted || run.ended !== undefined) return;
  if (
    run.lastStatus === status &&
    run.lastStatusTurn === run.turn &&
    run.lastStatusMsg === msg
  ) {
    return;
  }
  run.lastStatus = status;
  run.lastStatusTurn = run.turn;
  run.lastStatusMsg = msg;
  run.onStatus?.({
    status,
    turn: run.turn,
    ...(msg !== undefined ? { msg } : {}),
  });
};

const applyTerminalSnapshot = (
  run: CoreRun,
  item: Record<string, unknown>,
  onRecovered?: (item: Record<string, unknown>) => void,
): void => {
  if (typeof item['turn'] === 'number' && Number.isFinite(item['turn'])) {
    run.turn = item['turn'];
  }
  if (item['state'] === 'finished') {
    clearRecoveryTimer(run);
    run.recovering = false;
    run.ended = {
      kind: 'finished',
      exitCode: numberOrNull(item['exit_code']),
    };
    wakeRun(run);
    return;
  }
  if (run.recovering && item['state'] === 'live') {
    clearRecoveryTimer(run);
    run.recovering = false;
    onRecovered?.(item);
    wakeRun(run);
  }
  const parsed = agentStatusOf(item['status']);
  if (parsed !== undefined) {
    recordStatus(run, parsed.status, parsed.msg);
  }
};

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

const splitCommand = (command: string): string[] => {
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

const factPayloadOf = (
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

const sanitizeName = (value: string, fallback: string): string => {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, MAX_NAME_LEN)
    .replace(/[-_]+$/g, '');
  return cleaned.length > 0 ? cleaned : fallback;
};

const sanitizeLabel = (value: string): string =>
  value
    .replace(/[^A-Za-z0-9._:/-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_LABEL_LEN);

const within = async <T>(
  read: () => T | undefined,
  limitMs: number,
): Promise<T | undefined> => {
  for (let waited = 0; ; waited += POLL_MS) {
    const value = read();
    if (value !== undefined || waited >= limitMs) return value;
    await sleep(POLL_MS);
  }
};

const isBlockedStatus = (value: unknown): boolean =>
  value === 'blocked' || value === 'exited' || value === 'dead';

const isSendAccepted = (result: unknown): boolean => {
  if (!isRecord(result)) return true;
  if (result['ok'] === false || result['sent'] === false) return false;
  if (result['blocked'] === true || result['error']) return false;
  return (
    !isBlockedStatus(result['status']) && !isBlockedStatus(result['state'])
  );
};

const isInterruptAccepted = (result: unknown): boolean => {
  if (!isRecord(result)) return true;
  if (result['ok'] === false || result['stopped'] === false) return false;
  if (result['outcome'] === 'exited') return false;
  if (result['error']) return false;
  return (
    !isBlockedStatus(result['status']) && !isBlockedStatus(result['state'])
  );
};

const parseRunResult = (result: unknown): { address: string; pid?: number } => {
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

export const createHerdrCoreRunner = (deps: HerdrCoreDeps): RunnerPort => {
  const processes = deps.process;
  const createId = deps.createId ?? defaultCreateId;
  const now = deps.now ?? defaultNow;
  const recoveryGraceMs = deps.recoveryGraceMs ?? DEFAULT_RECOVERY_GRACE_MS;
  const rpc =
    deps.rpc ??
    createHerdrCoreRpcClient({
      repoRoot: deps.repoRoot,
      transport: deps.transport,
      requestTimeoutMs: deps.requestTimeoutMs,
      signal: deps.signal,
    });
  const runs = new Map<string, CoreRun>();
  const renamedSpaces = new Set<string>();
  let started = 0;
  let finished: string | undefined;
  let subscribed = false;
  let lastSeq = -1;
  let reconciling = false;
  let reconcileAgain = false;

  const findRunByAddress = (address: string): CoreRun | undefined => {
    for (const run of runs.values()) {
      if (run.address === address) return run;
    }
    return undefined;
  };

  const wakeAllRuns = (): void => {
    for (const run of runs.values()) wakeRun(run);
  };

  const exitRecovering = (run: CoreRun): void => {
    clearRecoveryTimer(run);
    run.recovering = false;
  };

  const enterRecovering = (run: CoreRun): void => {
    if (run.aborted || run.ended !== undefined) return;
    run.recovering = true;
    if (run.recoveryTimer !== undefined) return;
    run.recoveryTimer = setTimeout(() => {
      run.recoveryTimer = undefined;
      if (run.aborted || run.ended !== undefined || !run.recovering) return;
      run.recovering = false;
      run.ended = { kind: 'lost' };
      wakeRun(run);
    }, recoveryGraceMs);
  };

  const emitFact = (
    kind: HerdrCoreFactKind,
    address: string,
    data: Record<string, unknown> | undefined,
    seq: number | undefined,
  ): void => {
    if (deps.onEvent === undefined) return;
    const type =
      `[FACT]_HERDR_${kind.toUpperCase()}` as HerdrCoreFactEvent['type'];
    deps.onEvent({
      id: createId(),
      occurredAt: new Date(now()).toISOString(),
      type,
      payload: factPayloadOf(kind, address, data, seq),
    });
  };

  const reconcileTerminals = (
    terminals: readonly unknown[],
    markMissing = false,
  ): void => {
    const seen = new Set<string>();
    for (const item of terminals) {
      if (!isRecord(item) || typeof item['address'] !== 'string') continue;
      seen.add(item['address']);
      const run = findRunByAddress(item['address']);
      if (run === undefined) continue;
      applyTerminalSnapshot(run, item, (recovered) => {
        emitFact('restarted', run.address, recovered, undefined);
      });
    }
    if (!markMissing) return;
    for (const run of runs.values()) {
      if (run.ended !== undefined || run.aborted) continue;
      if (!seen.has(run.address) && !run.recovering) {
        emitFact('lost', run.address, undefined, undefined);
        enterRecovering(run);
      }
    }
  };

  const reconcileSnapshot = async (): Promise<void> => {
    if (reconciling) {
      reconcileAgain = true;
      return;
    }
    reconciling = true;
    try {
      do {
        reconcileAgain = false;
        const result = await rpc.call<unknown>('terminal.list', {
          all: true,
          labels: { genba: 'true' },
        });
        if (isRecord(result) && Array.isArray(result['terminals'])) {
          reconcileTerminals(result['terminals'], true);
        }
      } while (reconcileAgain);
    } catch {
      // Best-effort: snapshot recovery failure must not crash the cell.
    } finally {
      reconciling = false;
    }
  };

  const handleNotification = (notification: HerdrCoreRpcNotification): void => {
    const { method, params } = notification;
    if (method === 'heartbeat') return;

    if (method === 'missed') {
      if (params !== undefined && typeof params['seq'] === 'number') {
        lastSeq = Math.max(lastSeq, params['seq']);
      }
      if (params !== undefined && Array.isArray(params['terminals'])) {
        reconcileTerminals(params['terminals'], true);
      } else {
        void reconcileSnapshot();
      }
      return;
    }

    if (method !== 'event' || params === undefined) return;
    const seq =
      typeof params['seq'] === 'number' && Number.isFinite(params['seq'])
        ? params['seq']
        : undefined;
    if (seq !== undefined) {
      if (seq <= lastSeq) return;
      lastSeq = seq;
    }

    const kind = params['type'];
    if (!isFactKind(kind)) return;

    const data = isRecord(params['data']) ? params['data'] : undefined;
    const address =
      typeof params['terminal'] === 'string' && params['terminal'].length > 0
        ? params['terminal']
        : typeof data?.['address'] === 'string' && data['address'].length > 0
          ? data['address']
          : undefined;
    if (address === undefined) return;

    emitFact(kind, address, data, seq);

    const run = findRunByAddress(address);
    if (run === undefined) return;
    if (TERMINAL_END_KINDS.has(kind)) {
      exitRecovering(run);
      run.ended = {
        kind,
        exitCode: numberOrNull(data?.['exit_code']),
      };
      wakeRun(run);
      return;
    }
    if (kind === 'lost') {
      enterRecovering(run);
      return;
    }
    if (kind === 'restarted') {
      exitRecovering(run);
      wakeRun(run);
      return;
    }
    if (typeof data?.['turn'] === 'number' && Number.isFinite(data['turn'])) {
      run.turn = data['turn'];
    }
    if (kind === 'status') {
      const parsed = agentStatusOf(data?.['status']) ?? agentStatusOf(data);
      if (parsed !== undefined) {
        const msg =
          parsed.msg ??
          (typeof data?.['msg'] === 'string' ? data['msg'] : undefined);
        recordStatus(run, parsed.status, msg);
      }
    }
  };

  const ensureEventStream = (): void => {
    if (subscribed || deps.signal?.aborted) return;
    subscribed = true;
    rpc.subscribe(
      { genba: 'true' },
      {
        onSnapshot: (seq, terminals) => {
          lastSeq = seq;
          reconcileTerminals(terminals, false);
        },
        onNotification: handleNotification,
        onDisconnect: () => {
          wakeAllRuns();
        },
      },
    );
  };

  const stopEventStream = (): void => {
    subscribed = false;
    rpc.stopEvents();
    for (const run of runs.values()) {
      clearRecoveryTimer(run);
    }
    wakeAllRuns();
  };

  if (deps.signal !== undefined && !deps.signal.aborted) {
    deps.signal.addEventListener('abort', stopEventStream, { once: true });
  }

  const checkRunDone = (run: CoreRun): { exitCode: number } | undefined => {
    if (run.ended !== undefined) {
      return {
        exitCode:
          run.ended.kind === 'finished' &&
          typeof run.ended.exitCode === 'number'
            ? run.ended.exitCode
            : LOST_EXIT,
      };
    }
    if (run.aborted) {
      return { exitCode: LOST_EXIT };
    }
    return undefined;
  };

  const pollFallbackGet = async (run: CoreRun): Promise<void> => {
    try {
      const result = await rpc.call<unknown>('terminal.get', {
        terminal: run.address,
      });
      if (isRecord(result)) {
        applyTerminalSnapshot(run, result, (recovered) => {
          emitFact('restarted', run.address, recovered, undefined);
        });
      }
    } catch {
      // Best-effort: fallback probe failure retries on next bounded tick.
    }
  };

  const hasLiveLogsTerminal = async (workspace: string): Promise<boolean> => {
    try {
      const result = await rpc.call<unknown>('terminal.list', {
        labels: {
          genba: 'true',
          genba_workspace: workspace,
          'herdr.tab': LOGS_TAB,
        },
      });
      if (!isRecord(result) || !Array.isArray(result['terminals'])) {
        return false;
      }
      return result['terminals'].some(
        (item) =>
          isRecord(item) &&
          typeof item['address'] === 'string' &&
          (item['state'] === undefined || item['state'] === 'live'),
      );
    } catch {
      return false;
    }
  };

  const renameEntity = async (args: string[]): Promise<boolean> => {
    for (let attempt = 0; ; attempt += 1) {
      if (deps.signal?.aborted) return false;
      let result: { exitCode: number; stdout: string; stderr: string };
      try {
        result = await processes.run(HERDR_APP, args, deps.repoRoot);
      } catch {
        // Best-effort: herdr-app is optional and absent on headless hosts.
        return false;
      }
      if (result.exitCode === 0) return true;
      const delay = RENAME_RETRY_DELAYS_MS[attempt];
      if (
        delay === undefined ||
        deps.signal?.aborted ||
        !isAdoptionRace(result.stdout, result.stderr)
      ) {
        return false;
      }
      await sleep(delay, deps.signal);
    }
  };

  const renameSpace = async (workspace: string): Promise<void> => {
    if (renamedSpaces.has(workspace)) return;
    if (
      await renameEntity([
        'do',
        'space.rename',
        '--id',
        workspace,
        '--name',
        workspace,
      ])
    ) {
      renamedSpaces.add(workspace);
    }
  };

  const renameTab = async (tab: string): Promise<void> => {
    await renameEntity(['do', 'tab.rename', '--id', tab, '--name', tab]);
  };

  const ensureLogsTerminal = async (
    workspace: string,
    logsCommand: string,
  ): Promise<void> => {
    const logsArgv = splitCommand(logsCommand);
    if (logsArgv.length === 0) return;
    try {
      if (!(await hasLiveLogsTerminal(workspace))) {
        await rpc.call('terminal.run', {
          argv: logsArgv,
          cwd: deps.repoRoot,
          name: sanitizeName(`${workspace}-${LOGS_TAB}`, LOGS_TAB),
          labels: {
            genba: 'true',
            genba_tab: LOGS_TAB,
            genba_workspace: workspace,
            'herdr.space': workspace,
            'herdr.tab': LOGS_TAB,
            where: `${workspace} / ${LOGS_TAB}`,
          },
          no_parent: true,
          no_notify: true,
        });
      }
      await renameSpace(workspace);
      await renameTab(LOGS_TAB);
    } catch {
      // Best-effort: failing to spawn the logs tab must not block the station run.
    }
  };

  const disableKeep = async (address: string): Promise<void> => {
    try {
      await rpc.call('terminal.keep', { terminal: address, keep: false });
    } catch {
      // Best-effort: terminal may already be gone or recovering.
    }
  };

  const killTerminal = async (address: string): Promise<void> => {
    try {
      await rpc.call('terminal.kill', { terminal: address });
    } catch {
      // Best-effort: terminal may already be gone.
    }
  };

  const removeTerminal = async (address: string): Promise<void> => {
    try {
      await rpc.call('terminal.rm', { terminal: address });
    } catch {
      // Best-effort: failing to remove a finished terminal must not fail delivery.
    }
  };

  const saveScreen = (run: CoreRun, refresh = false): Promise<void> => {
    if (!refresh && run.screenSave !== undefined) return run.screenSave;
    const capture = (async () => {
      try {
        const result = await rpc.call<unknown>('terminal.read', {
          terminal: run.address,
          lines: LOG_LINES,
        });
        const text =
          isRecord(result) && typeof result['text'] === 'string'
            ? result['text']
            : undefined;
        if (text !== undefined && text.trim().length > 0) {
          writeFileSync(run.logPath, text);
        }
      } catch {
        // Best-effort: a closed or failing terminal must not reject wait or abort.
      }
    })();
    run.screenSave = capture;
    return capture;
  };

  const groupGone = async (pid: number): Promise<boolean> =>
    (await within(
      () => (processes.isGroupAlive(pid) ? undefined : true),
      KILL_AFTER_MS,
    )) ?? false;

  const stopGroup = async (pid: number): Promise<boolean> => {
    if (!processes.isGroupAlive(pid)) return true;
    processes.signalGroup(pid, 'SIGTERM');
    if (await groupGone(pid)) return true;
    processes.signalGroup(pid, 'SIGKILL');
    return groupGone(pid);
  };

  return {
    start: async (spec: RunSpec): Promise<RunHandle> => {
      if (spec.pane === undefined) {
        throw new Error('a herdr-core run needs a pane');
      }
      started += 1;
      const id = `hc-${started}`;
      mkdirSync(dirname(spec.logPath), { recursive: true });
      if (finished !== undefined) {
        const stale = finished;
        finished = undefined;
        await removeTerminal(stale);
      }
      ensureEventStream();
      const name = sanitizeName(spec.pane.tab, id);
      const workspace = sanitizeLabel(spec.pane.workspace);
      const tab = sanitizeLabel(spec.pane.tab);
      await ensureLogsTerminal(workspace, spec.pane.logsCommand);
      const env = childEnvOf(
        spec.env,
        spec.inherit,
        process.env,
        spec.protectedPrefixes,
      );
      let address: string | undefined;
      let pid: number | undefined;
      try {
        const result = await rpc.call<unknown>('terminal.run', {
          argv: [spec.command, ...spec.args],
          cwd: spec.cwd,
          env,
          name,
          labels: {
            genba: 'true',
            genba_tab: tab,
            genba_workspace: workspace,
            'herdr.space': workspace,
            'herdr.tab': tab,
            where: `${workspace} / ${tab}`,
          },
          no_parent: true,
          no_notify: true,
          keep: true,
          size: { cols: DEFAULT_COLS, rows: DEFAULT_ROWS },
        });
        const parsed = parseRunResult(result);
        address = parsed.address;
        pid = parsed.pid;
        await renameSpace(workspace);
        await renameTab(tab);
      } catch (error) {
        if (address !== undefined) {
          await killTerminal(address);
          await removeTerminal(address);
        }
        throw error;
      }
      runs.set(id, {
        address,
        logPath: spec.logPath,
        ...(pid !== undefined ? { pid } : {}),
        aborted: false,
        recovering: false,
        turn: 0,
        onStatus: spec.onStatus,
        waiters: new Set(),
      });
      return pid !== undefined ? { id, pid } : { id };
    },
    abort: async (handle) => {
      const run = runs.get(handle.id);
      if (run === undefined) return true;
      run.aborted = true;
      exitRecovering(run);
      wakeRun(run);
      const wasAlive =
        run.pid !== undefined ? processes.isGroupAlive(run.pid) : false;
      let stopped = false;
      const finishing = (async () => {
        await disableKeep(run.address);
        await killTerminal(run.address);
        stopped = run.pid !== undefined ? await stopGroup(run.pid) : true;
        await saveScreen(run, wasAlive);
      })();
      run.finishing = finishing;
      await finishing;
      if (stopped) {
        finished = run.address;
        runs.delete(handle.id);
      }
      return stopped;
    },
    wait: async (handle) => {
      const run = runs.get(handle.id);
      if (run === undefined) throw new Error(`unknown run ${handle.id}`);
      for (;;) {
        const done = checkRunDone(run);
        if (done !== undefined) {
          if (run.finishing !== undefined) await run.finishing;
          await saveScreen(run);
          return done;
        }
        if (rpc.isEventsConnected()) {
          await waitForSignal(run);
          continue;
        }
        await pollFallbackGet(run);
        if (checkRunDone(run) !== undefined) continue;
        await waitForSignal(run, FALLBACK_POLL_MS);
      }
    },
    send: async (handle, text, options) => {
      const run = runs.get(handle.id);
      if (
        run === undefined ||
        run.aborted ||
        run.ended !== undefined ||
        run.recovering
      ) {
        return false;
      }
      const params: Record<string, unknown> = {
        terminal: run.address,
        text,
        ...(options?.ifStatus !== undefined ? { if: options.ifStatus } : {}),
      };
      try {
        const result = await rpc.call<unknown>('terminal.send', params);
        return isSendAccepted(result);
      } catch {
        return false;
      }
    },
    interrupt: async (handle) => {
      const run = runs.get(handle.id);
      if (
        run === undefined ||
        run.aborted ||
        run.ended !== undefined ||
        run.recovering
      ) {
        return false;
      }
      try {
        const result = await rpc.call<unknown>('terminal.interrupt', {
          terminal: run.address,
        });
        return isInterruptAccepted(result);
      } catch {
        return false;
      }
    },
    closeFinished: async () => {
      if (finished !== undefined) {
        const address = finished;
        finished = undefined;
        await removeTerminal(address);
      }
      if (runs.size === 0) {
        stopEventStream();
      }
    },
  };
};
