import type { ProcessPort } from '@repo/os-kit/ports/process.port';
import type { HerdrCoreRpcClient } from './herdr-core-rpc.ts';
import { isRecord, sanitizeName, splitCommand } from './herdr-core-protocol.ts';

const HERDR_APP = 'herdr-app';
const LOGS_TAB = 'logs';
const RENAME_RETRY_DELAYS_MS = [100, 200, 400, 800] as const;
const RENAME_RETRY_PATTERN = /no (?:space|tab)\b/i;

export type HerdrAppHelper = {
  renameSpace: (workspace: string) => Promise<void>;
  renameTab: (tab: string) => Promise<void>;
  ensureLogsTerminal: (workspace: string, logsCommand: string) => Promise<void>;
};

const isAdoptionRace = (stdout: string, stderr: string): boolean =>
  RENAME_RETRY_PATTERN.test(`${stdout}\n${stderr}`);

export const sleep = (ms: number, signal?: AbortSignal): Promise<void> => {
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

export const createHerdrAppHelper = ({
  processes,
  rpc,
  repoRoot,
  signal,
}: {
  processes: ProcessPort;
  rpc: HerdrCoreRpcClient;
  repoRoot: string;
  signal?: AbortSignal;
}): HerdrAppHelper => {
  const renamedSpaces = new Set<string>();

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
      if (signal?.aborted) return false;
      let result: { exitCode: number; stdout: string; stderr: string };
      try {
        result = await processes.run(HERDR_APP, args, repoRoot);
      } catch {
        // Best-effort: herdr-app is optional and absent on headless hosts.
        return false;
      }
      if (result.exitCode === 0) return true;
      const delay = RENAME_RETRY_DELAYS_MS[attempt];
      if (
        delay === undefined ||
        signal?.aborted ||
        !isAdoptionRace(result.stdout, result.stderr)
      ) {
        return false;
      }
      await sleep(delay, signal);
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
          cwd: repoRoot,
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

  return { renameSpace, renameTab, ensureLogsTerminal };
};
