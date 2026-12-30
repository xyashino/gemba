import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCliFactoryClient } from '@repo/factory-client/cli-client';
import { createForgeRouter, createGitAdapter } from '@repo/cell/probes';
import { parseRepoManifest } from '@repo/line/manifest';
import type { RepoManifest } from '@repo/line/manifest';
import { MANIFEST_PATH } from '@repo/line/runtime-paths';
import { createProcessAdapter } from '@repo/os-kit/process/spawn';
import { syncIssueOrders } from './issue-orders-sync.ts';

const MS_PER_SECOND = 1_000;

export type IssuePollerOptions = {
  intervalSeconds: number;
  sync: () => Promise<unknown>;
  warn?: (message: string) => void;
};

export type DaemonIssuePollerOptions = {
  repoRoot: string;
  daemonUrl: string;
  cliToken: string;
  warn?: (message: string) => void;
};

const readManifest = (
  repoRoot: string,
  warn: (message: string) => void,
): RepoManifest | null => {
  const path = join(repoRoot, MANIFEST_PATH);
  if (!existsSync(path)) return null;
  try {
    return parseRepoManifest(JSON.parse(readFileSync(path, 'utf8')));
  } catch (error) {
    warn(
      `issue poller disabled: invalid ${MANIFEST_PATH}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return null;
  }
};

export const startIssuePoller = ({
  intervalSeconds,
  sync,
  warn = (message) => console.error(message),
}: IssuePollerOptions): (() => void) => {
  if (intervalSeconds <= 0) return () => {};
  let stopped = false;
  let inFlight = false;
  const tick = () => {
    if (stopped || inFlight) return;
    inFlight = true;
    void sync()
      .catch((error: unknown) => {
        if (stopped) return;
        warn(
          `issue poll failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      })
      .finally(() => {
        inFlight = false;
      });
  };
  const timer = setInterval(tick, intervalSeconds * MS_PER_SECOND);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
};

export const startDaemonIssuePoller = ({
  repoRoot,
  daemonUrl,
  cliToken,
  warn = (message) => console.error(message),
}: DaemonIssuePollerOptions): (() => void) => {
  const manifest = readManifest(repoRoot, warn);
  if (manifest === null || manifest.orders.pollIntervalSeconds <= 0) {
    return () => {};
  }
  const processes = createProcessAdapter();
  const git = createGitAdapter(processes);
  const forge = createForgeRouter({
    process: processes,
    git,
    config: { provider: manifest.git.provider, host: manifest.git.host },
  });
  const api = createCliFactoryClient({ url: daemonUrl, token: cliToken });
  return startIssuePoller({
    intervalSeconds: manifest.orders.pollIntervalSeconds,
    warn,
    sync: () => syncIssueOrders({ repoRoot, manifest, forge, api }),
  });
};
