import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Project } from '@repo/contracts/projects.contract';
import { createCliFactoryClient } from '@repo/factory-client/cli-client';
import type { CliFactoryClient } from '@repo/factory-client/cli-client';
import { createForgeRouter, createGitAdapter } from '@repo/cell/probes';
import { resolveHostSlug } from '@repo/line/claim-labels';
import { parseRepoManifest } from '@repo/line/manifest';
import type { RepoManifest } from '@repo/line/manifest';
import { MANIFEST_PATH } from '@repo/line/runtime-paths';
import { createProcessAdapter } from '@repo/os-kit/process/spawn';
import { syncIssueOrders } from './issue-orders-sync.ts';

const MS_PER_SECOND = 1_000;
const DEFAULT_TICK_SECONDS = 5;

export type IssuePollerOptions = {
  intervalSeconds: number;
  sync: () => Promise<unknown>;
  warn?: (message: string) => void;
};

export type DaemonIssuePollerOptions = {
  daemonUrl: string;
  cliToken: string;
  tickIntervalSeconds?: number;
  warn?: (message: string) => void;
};

export type PollProjectsDeps = {
  api: CliFactoryClient;
  lastPolledAt: Map<string, number>;
  now?: () => number;
  readManifest?: (
    rootPath: string,
    warn: (message: string) => void,
  ) => RepoManifest | null;
  syncProject?: (project: Project, manifest: RepoManifest) => Promise<unknown>;
  warn?: (message: string) => void;
};

const readManifestFile = (
  repoRoot: string,
  warn: (message: string) => void,
): RepoManifest | null => {
  const path = join(repoRoot, MANIFEST_PATH);
  if (!existsSync(path)) return null;
  try {
    return parseRepoManifest(JSON.parse(readFileSync(path, 'utf8')));
  } catch (error) {
    warn(
      `issue poller skipped ${repoRoot}: invalid ${MANIFEST_PATH}: ${error instanceof Error ? error.message : String(error)}`,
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

export const pollRegisteredProjects = async ({
  api,
  lastPolledAt,
  now = Date.now,
  readManifest = readManifestFile,
  syncProject,
  warn = (message) => console.error(message),
}: PollProjectsDeps): Promise<void> => {
  const { items } = await api.projects.list();
  const gitForgeProjects = items.filter(
    (project) => project.adapter === 'git-forge',
  );
  const currentTime = now();
  for (const project of gitForgeProjects) {
    try {
      const manifest = readManifest(project.rootPath, warn);
      if (manifest === null || manifest.orders.pollIntervalSeconds <= 0) {
        continue;
      }
      const intervalMs = manifest.orders.pollIntervalSeconds * MS_PER_SECOND;
      const last = lastPolledAt.get(project.id) ?? 0;
      if (currentTime - last < intervalMs) continue;
      lastPolledAt.set(project.id, currentTime);
      if (syncProject !== undefined) {
        await syncProject(project, manifest);
      } else {
        const processes = createProcessAdapter();
        const git = createGitAdapter(processes);
        const forge = createForgeRouter({
          process: processes,
          git,
          config: { provider: manifest.git.provider, host: manifest.git.host },
        });
        await syncIssueOrders({
          repoRoot: project.rootPath,
          projectId: project.id,
          manifest,
          forge,
          api,
          git,
          host: resolveHostSlug(),
        });
      }
    } catch (error) {
      warn(
        `issue poll failed for project ${project.name} (${project.id}): ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
};

export const startDaemonIssuePoller = ({
  daemonUrl,
  cliToken,
  tickIntervalSeconds = DEFAULT_TICK_SECONDS,
  warn = (message) => console.error(message),
}: DaemonIssuePollerOptions): (() => void) => {
  const api = createCliFactoryClient({ url: daemonUrl, token: cliToken });
  const lastPolledAt = new Map<string, number>();
  return startIssuePoller({
    intervalSeconds: tickIntervalSeconds,
    warn,
    sync: () => pollRegisteredProjects({ api, lastPolledAt, warn }),
  });
};
