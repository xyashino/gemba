import type { JobContext, Workspace } from '../runtime/context.ts';

export type PrepareWorkspaceOptions = {
  changeover?: boolean;
  runHook?: boolean;
};

export type PreparedWorkspace = {
  cwd: string;
  workspace: Workspace;
  env?: Readonly<Record<string, string>>;
  cleanup?: () => Promise<void>;
  hookFailure?: string | null;
};

export type WorkspaceAdapter = {
  prepare(
    job: JobContext,
    opts?: PrepareWorkspaceOptions,
  ): Promise<PreparedWorkspace>;
  reset(job: JobContext): Promise<void>;
  teardown(job: JobContext, workspace?: PreparedWorkspace): Promise<void>;
};
