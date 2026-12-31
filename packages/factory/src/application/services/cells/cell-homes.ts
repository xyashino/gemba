import { join } from 'node:path';
import {
  CELLS_DIR,
  cellDirOf,
  crashPathOf,
  hostCellDirOf,
  hostCellsDirOf,
  hostCrashPathOf,
  hostProcessLogPathOf,
  hostTimelinePathOf,
  slotOf,
  timelinePathOf,
  workspaceLabelOf,
} from '@repo/line/cells';
import { parseRepoManifest } from '@repo/line/manifest';
import { DATA_DIR, MANIFEST_PATH } from '@repo/line/runtime-paths';
import { timelineLineOf } from '@repo/line/timeline';
import type { FsPort } from '@repo/os-kit/ports/fs.port';
import type { WorkspacePort } from '@repo/os-kit/ports/workspace.port';

export type CellHomes = {
  /** a fresh log and workspace; after a crash the old log is kept */
  open(cellId: string, options: { crashed: boolean }): Promise<void>;
  close(cellId: string): Promise<void>;
  /** every Cell that left something behind */
  known(): Promise<string[]>;
  note(cellId: string, action: string, detail?: string): Promise<void>;
};

export type CellHomeDeps = {
  fs: FsPort;
  workspaces: WorkspacePort;
  repoRoot: string;
  dataDir?: string;
  selfCommand: readonly string[];
  now: () => string;
  warn: (message: string) => void;
};

export const createCellHomes = (deps: CellHomeDeps): CellHomes => {
  const { dataDir } = deps;
  const at = (path: string): string => join(deps.repoRoot, path);
  const cellsDir = (): string =>
    dataDir === undefined ? at(CELLS_DIR) : hostCellsDirOf(dataDir);
  const cellDir = (cellId: string): string =>
    dataDir === undefined
      ? at(cellDirOf(cellId))
      : hostCellDirOf(dataDir, cellId);
  const eventsPath = (cellId: string): string =>
    dataDir === undefined
      ? at(timelinePathOf(cellId))
      : hostTimelinePathOf(dataDir, cellId);
  const crashPath = (cellId: string): string =>
    dataDir === undefined
      ? at(crashPathOf(cellId))
      : hostCrashPathOf(dataDir, cellId);
  const processLogOf = (cellId: string): string =>
    dataDir === undefined
      ? at(`${DATA_DIR}/logs/${cellId}.log`)
      : hostProcessLogPathOf(dataDir, cellId);

  const projectName = async (): Promise<string> => {
    try {
      const manifest = parseRepoManifest(
        JSON.parse(await deps.fs.readText(at(MANIFEST_PATH))) as unknown,
      );
      return manifest.project;
    } catch {
      return 'host';
    }
  };

  // Cleanup must finish even when hc is unavailable.
  const dropWorkspace = async (cellId: string): Promise<void> => {
    try {
      const project = await projectName();
      await deps.workspaces.remove(
        workspaceLabelOf(project, dataDir ?? deps.repoRoot, cellId),
      );
    } catch (error) {
      deps.warn(`${cellId}: workspace not removed: ${String(error)}`);
    }
  };

  // Opening the logs terminal is best-effort so headless hosts can still start cells.
  const openWorkspace = async (cellId: string): Promise<void> => {
    if (deps.selfCommand.length === 0) return;
    try {
      const project = await projectName();
      await deps.workspaces.ensure(
        workspaceLabelOf(project, dataDir ?? deps.repoRoot, cellId),
        [...deps.selfCommand, 'watch', '--full', '--clear', '--cell', cellId],
      );
    } catch (error) {
      deps.warn(`${cellId}: workspace not opened: ${String(error)}`);
    }
  };

  return {
    open: async (cellId, { crashed }) => {
      const events = eventsPath(cellId);
      let kept = '';
      if (crashed) {
        for (const path of [crashPath(cellId), events]) {
          if (await deps.fs.exists(path)) kept += await deps.fs.readText(path);
        }
      }
      await dropWorkspace(cellId);
      await deps.fs.removeDir(cellDir(cellId));
      if (!crashed) await deps.fs.remove(processLogOf(cellId));
      if (kept !== '') {
        await deps.fs.writeText(crashPath(cellId), kept, 0o600);
      }
      await deps.fs.writeText(events, '', 0o600);
      await openWorkspace(cellId);
    },
    close: async (cellId) => {
      await dropWorkspace(cellId);
      await deps.fs.removeDir(cellDir(cellId));
      await deps.fs.remove(processLogOf(cellId));
    },
    known: async () =>
      (await deps.fs.list(cellsDir())).filter((name) => slotOf(name) !== null),
    note: async (cellId, action, detail) => {
      try {
        await deps.fs.appendText(
          eventsPath(cellId),
          timelineLineOf({ at: deps.now(), cell: cellId, action, detail }),
        );
      } catch (error) {
        deps.warn(`${cellId}: timeline not written: ${String(error)}`);
      }
    },
  };
};
