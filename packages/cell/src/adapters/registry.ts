import type { ProjectAdapter } from '@repo/contracts/projects.contract';
import type { DeliveryAdapter } from '../ports/delivery.port.ts';
import type { WorkspaceAdapter } from '../ports/workspace.port.ts';
import { dirDeliveryAdapter, dirWorkspaceAdapter } from './dir/index.ts';
import {
  gitForgeDeliveryAdapter,
  gitForgeWorkspaceAdapter,
} from './git-forge/index.ts';

export type ProjectAdapterBundle = {
  workspace: WorkspaceAdapter;
  delivery: DeliveryAdapter;
};

export const adapterFor = (adapter: ProjectAdapter): ProjectAdapterBundle => {
  switch (adapter) {
    case 'git-forge':
      return {
        workspace: gitForgeWorkspaceAdapter,
        delivery: gitForgeDeliveryAdapter,
      };
    case 'dir':
      return {
        workspace: dirWorkspaceAdapter,
        delivery: dirDeliveryAdapter,
      };
    default: {
      const exhaustive: never = adapter;
      throw new Error(`unknown project adapter: ${String(exhaustive)}`);
    }
  }
};
