import { randomBytes } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { createNodeFs } from '@repo/os-kit/fs/node-fs';
import { createPidFile } from '@repo/os-kit/fs/pid-file';
import { createHerdrWorkspaces } from '@repo/os-kit/herdr-workspaces';
import { orderBranchOf } from '@repo/line/branch';
import { onceIdOf } from '@repo/line/cells';
import { orderSlugOf, parseOrderIssue } from '@repo/line/order';
import type { ParsedOrder } from '@repo/line/order';
import {
  DATA_DIR,
  WORKTREES_DIR,
  isAssetName,
  linePathOf,
} from '@repo/line/runtime-paths';
import { renderEntry, renderHeader } from '@repo/line/timeline';
import { createCellFactoryClient } from '@repo/factory-client/cell-client';
import { createCliFactoryClient } from '@repo/factory-client/cli-client';
import { cellDepsOf } from '@repo/cell/deps';
import { runCellLoop } from '@repo/cell/loop';
import { EMBEDDED_URL, createEmbeddedFactory } from '@repo/factory/embedded';
import {
  CliError,
  isTtyOf,
  manifestOf,
  onSignalOf,
  repoRootOf,
} from '../cli/context.ts';
import type { CliDeps } from '../cli/context.ts';
import { parseIssueNumberArg } from '../cli/commands/orders.ts';
import { readTextIfPresent } from '../cli/fs.ts';
import { readOrders } from '../cli/services/orders-reader.ts';
import { timelineReader } from '../cli/services/timeline-reader.ts';
import { EXIT } from '../domain/exit-codes.ts';
import { untilSettled } from './local-api.ts';

const POLL_MS = 500;
const INTERRUPTED_EXIT = 130;
const ID_BYTES = 4;
// "<order> <station> attempt N" and "<order> <station> -> <outcome>".
const PROGRESS = / (attempt \d+|-> \w+)$/;
const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

export type OnceOptions = {
  noDeliver: boolean;
  slug?: string;
  line?: string;
  base?: string;
};

type RunOptions = {
  deliver?: boolean;
  baseRef?: string;
  branch?: string;
  replacesSha?: string;
  skipOrderRemoval?: boolean;
  skipMemoryAutoUpdate?: boolean;
  allowExistingBranch?: boolean;
  fallbackLine?: { name: string; text: string };
};

// Read once, so editing a line file cannot change a run midway.
const readOnce = (
  root: string,
  fallbackLine?: { name: string; text: string },
) => {
  const read = new Map<string, string>();
  return (path: string): string | undefined => {
    const full = join(root, path);
    if (!read.has(full)) {
      const text =
        readTextIfPresent(full) ??
        (fallbackLine !== undefined && path === linePathOf(fallbackLine.name)
          ? fallbackLine.text
          : undefined);
      if (text !== undefined) read.set(full, text);
    }
    return read.get(full);
  };
};

const singleOrder = async (
  deps: CliDeps,
  root: string,
  target: string,
): Promise<ParsedOrder> => {
  const issueNumber = parseIssueNumberArg(target);
  let order: ParsedOrder;
  if (issueNumber !== null) {
    const manifest = await manifestOf(deps, root);
    const issue = await deps.forgeOf(manifest).getIssue(root, issueNumber);
    try {
      const parsed = parseOrderIssue(issue, manifest.defaults.line);
      if (parsed.parentRef !== null) {
        throw new CliError(
          '--once runs one order alone: remove depends_on, or use the queue',
        );
      }
      order = parsed;
    } catch (error) {
      if (error instanceof CliError) throw error;
      throw new CliError(
        `invalid order issue #${issueNumber}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  } else {
    const orders = await readOrders(deps, [target]);
    const [first] = orders;
    if (orders.length !== 1 || first === undefined) {
      throw new CliError('`genba run` takes one order file or issue number');
    }
    order = first;
  }
  if (order.parentSlug !== null) {
    throw new CliError(
      '--once runs one order alone: remove depends_on, or use the queue',
    );
  }
  if (order.status !== 'queued') {
    throw new CliError(`order status is "${order.status}", not queued`);
  }
  return order;
};

const slugFlagOf = (value: string): string => {
  const slug = orderSlugOf(value);
  if (slug === null) {
    throw new CliError(
      `--slug "${value}": use lowercase letters, digits and dashes`,
    );
  }
  return slug;
};

const lineFlagOf = (root: string, name: string): string => {
  if (
    !isAssetName(name) ||
    readTextIfPresent(join(root, linePathOf(name))) === undefined
  ) {
    throw new CliError(`--line "${name}": ${linePathOf(name)} does not exist`);
  }
  return name;
};

const baseFlagOf = async (
  deps: CliDeps,
  root: string,
  ref: string,
): Promise<string> => {
  if (!(await deps.git.hasCommit(root, ref))) {
    throw new CliError(`--base "${ref}" does not resolve to a commit`);
  }
  return ref;
};

const startTimelineStream = (
  deps: CliDeps,
  root: string,
  orderSlug: string,
  cellId: string,
) => {
  const color = isTtyOf(deps);
  const read = timelineReader(root, { cell: cellId });
  const print = async (): Promise<void> => {
    for (const entry of await read()) deps.out(renderEntry(entry, color));
  };
  deps.out(renderHeader({ order: orderSlug }, color));
  let printing = Promise.resolve();
  const timer = setInterval(() => {
    printing = printing.then(print);
  }, POLL_MS);
  return async (): Promise<void> => {
    clearInterval(timer);
    await printing;
    await print();
  };
};

const reportOnceOutcome = async (
  deps: CliDeps,
  order: ParsedOrder,
  cellId: string,
  factory: Awaited<ReturnType<typeof createEmbeddedFactory>>,
  interrupted: boolean,
): Promise<number> => {
  const result = (await factory.order(order.slug))!;
  const delivered = result.status === 'delivered';
  if (delivered || interrupted) {
    await factory.homes.close(cellId);
  }
  if (interrupted) {
    deps.err(`${order.slug}: interrupted, the worktree is kept`);
    return INTERRUPTED_EXIT;
  }
  deps.out(
    `${order.slug}: ${result.status}${result.prUrl === null ? '' : ` ${result.prUrl}`}`,
  );
  if (delivered) return EXIT.ok;
  for (const job of await factory.jobsOf(result.id)) {
    if (job.status === 'failed') {
      deps.err(`${job.stationId} #${job.attempt}: ${job.summary ?? ''}`);
    }
  }
  return EXIT.refused;
};

export const runOrderOnce = async (
  deps: CliDeps,
  order: ParsedOrder,
  options?: RunOptions,
): Promise<number> => {
  const root = realpathSync(await repoRootOf(deps));
  const dataDir = join(root, DATA_DIR);
  await deps.git.excludeLocally(root, `${DATA_DIR}/`);
  const lock = createPidFile(`once-${order.slug}.lock`);
  if (!(await lock.acquire(dataDir, process.pid))) {
    throw new CliError(`${order.slug} is already running with --once`);
  }
  const cellId = onceIdOf(randomBytes(ID_BYTES).toString('hex'));
  const workspaces = createHerdrWorkspaces({
    process: deps.process,
    repoRoot: root,
  });
  const stop = new AbortController();
  let interrupted = false;
  const offSignals: (() => void)[] = [];
  const interrupt = (): void => {
    interrupted = true;
    stop.abort();
  };
  try {
    const branch = options?.branch ?? orderBranchOf(order.slug, order.type);
    if (
      !options?.allowExistingBranch &&
      (await deps.git.branchHead(root, branch)) !== null
    ) {
      throw new CliError(
        `branch ${branch} exists from an earlier run: rename the order file, or remove ${WORKTREES_DIR}/${order.slug} and the branch`,
      );
    }
    const factory = await createEmbeddedFactory({
      cellId,
      readRepo: readOnce(root, options?.fallbackLine),
      homes: {
        fs: createNodeFs(),
        workspaces,
        repoRoot: root,
        selfCommand: deps.selfCommand,
        now: () => new Date().toISOString(),
        warn: deps.err,
      },
    });
    const cliApi = createCliFactoryClient({
      url: EMBEDDED_URL,
      token: factory.cliToken,
      fetch: factory.fetch,
    });
    const cellApi = createCellFactoryClient({
      url: EMBEDDED_URL,
      token: factory.cellToken,
      fetch: factory.fetch,
    });
    await cliApi.orders.import({
      orders: [order],
    });
    await factory.homes.open(cellId, {
      crashed: false,
    });
    for (const signal of STOP_SIGNALS) {
      offSignals.push(onSignalOf(deps, signal, interrupt));
    }

    const flushTimeline = startTimelineStream(deps, root, order.slug, cellId);
    try {
      await runCellLoop(
        cellDepsOf({
          cellId,
          repoRoot: root,
          deliver: options?.deliver,
          baseRef: options?.baseRef,
          branch: options?.branch,
          replacesSha: options?.replacesSha,
          skipOrderRemoval: options?.skipOrderRemoval,
          skipMemoryAutoUpdate: options?.skipMemoryAutoUpdate,
          fallbackLine: options?.fallbackLine,
          api: untilSettled(
            cellApi,
            async () => (await factory.order(order.slug))!.status,
            () => stop.abort(),
          ),
          signal: stop.signal,
          // No daemon watches this process; Ctrl+C stops the agent itself.
          trackRunner: async () => undefined,
          // Only problems: the timeline already shows the progress.
          log: (line) => {
            if (!PROGRESS.test(line)) deps.err(line);
          },
        }),
      );
    } finally {
      await flushTimeline();
    }

    return await reportOnceOutcome(deps, order, cellId, factory, interrupted);
  } finally {
    for (const off of offSignals) off();
    await lock.remove(dataDir);
  }
};

export const runOnce = async (
  deps: CliDeps,
  path: string,
  options: OnceOptions,
): Promise<number> => {
  const root = realpathSync(await repoRootOf(deps));
  const slug =
    options.slug === undefined ? undefined : slugFlagOf(options.slug);
  const line =
    options.line === undefined ? undefined : lineFlagOf(root, options.line);
  const baseRef =
    options.base === undefined
      ? undefined
      : await baseFlagOf(deps, root, options.base);
  const order = await singleOrder(deps, root, path);
  return runOrderOnce(
    deps,
    { ...order, slug: slug ?? order.slug, line: line ?? order.line },
    { deliver: !options.noDeliver, baseRef },
  );
};
