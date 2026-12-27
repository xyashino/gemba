import type { ProcessPort } from './ports/process.port.ts';
import type { WorkspacePort } from './ports/workspace.port.ts';

const HC = 'hc';
const LOGS_TAB = 'logs';
const MAX_LABEL_LEN = 64;
const MAX_NAME_LEN = 32;

export type HerdrWorkspaceDeps = {
  process: ProcessPort;
  repoRoot: string;
};

type ListedTerminal = {
  address: string;
  state?: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const sanitizeLabel = (value: string): string =>
  value
    .replace(/[^A-Za-z0-9._:/-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_LABEL_LEN);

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

const parseTerminals = (output: string): ListedTerminal[] => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    return [];
  }
  if (!isRecord(parsed) || !Array.isArray(parsed['terminals'])) return [];
  const terminals: ListedTerminal[] = [];
  for (const item of parsed['terminals']) {
    if (!isRecord(item) || typeof item['address'] !== 'string') continue;
    const address = item['address'].trim();
    if (address.length === 0) continue;
    terminals.push({
      address,
      state: typeof item['state'] === 'string' ? item['state'] : undefined,
    });
  }
  return terminals;
};

export const createHerdrWorkspaces = (
  deps: HerdrWorkspaceDeps,
): WorkspacePort => {
  const runBestEffort = async (args: string[]): Promise<void> => {
    try {
      await deps.process.run(HC, args, deps.repoRoot);
    } catch {
      // Best-effort: hc may be absent or the terminal may already be gone.
    }
  };

  const listTerminals = async (
    workspace: string,
    extraLabels: readonly string[] = [],
  ): Promise<ListedTerminal[] | null> => {
    try {
      const result = await deps.process.run(
        HC,
        [
          'ls',
          '--all',
          '--json',
          '--label',
          'genba=true',
          '--label',
          `genba_workspace=${workspace}`,
          ...extraLabels.flatMap((pair) => ['--label', pair]),
        ],
        deps.repoRoot,
      );
      if (result.exitCode !== 0) return null;
      return parseTerminals(result.stdout);
    } catch {
      return null;
    }
  };

  return {
    ensure: async (label, argv) => {
      const workspace = sanitizeLabel(label);
      if (workspace.length === 0 || argv.length === 0) return;
      const existing = await listTerminals(workspace, [
        `herdr.tab=${LOGS_TAB}`,
      ]);
      if (
        existing !== null &&
        existing.some(
          (terminal) =>
            terminal.state === undefined || terminal.state === 'live',
        )
      ) {
        return;
      }
      await runBestEffort([
        'run',
        '--bg',
        '--no-parent',
        '--no-notify',
        '--cwd',
        deps.repoRoot,
        '--name',
        sanitizeName(`${workspace}-${LOGS_TAB}`, LOGS_TAB),
        '--label',
        'genba=true',
        '--label',
        `genba_tab=${LOGS_TAB}`,
        '--label',
        `genba_workspace=${workspace}`,
        '--label',
        `herdr.space=${workspace}`,
        '--label',
        `herdr.tab=${LOGS_TAB}`,
        '--label',
        `where=${workspace} / ${LOGS_TAB}`,
        '--',
        ...argv,
      ]);
    },
    remove: async (label) => {
      const workspace = sanitizeLabel(label);
      if (workspace.length === 0) return;
      const terminals = await listTerminals(workspace);
      if (terminals === null) return;
      for (const terminal of terminals) {
        if (terminal.state !== 'finished') {
          await runBestEffort(['kill', terminal.address]);
        }
        await runBestEffort(['rm', terminal.address]);
      }
    },
  };
};
