import { detectForgeRemote as detectRemote } from '@repo/forge/detect';
import { createGitClient } from '@repo/forge/git';
import { createNodeFs } from '@repo/os-kit/fs/node-fs';
import type { ProcessPort } from '@repo/os-kit/ports/process.port';
import { createForgeRouter as buildForgeRouter } from './adapters/forge/forge.ts';
import { createRunnerCatalog as buildRunnerCatalog } from '@repo/runners/catalog';
import { consolidationPlanOf as buildConsolidationPlan } from './domain/memory.ts';
import type {
  ConsolidationPlan as MemoryConsolidationPlan,
  ConsolidationPlanInput as MemoryConsolidationPlanInput,
} from './domain/memory.ts';
import type { ForgePort as Forge } from './ports/forge.port.ts';
import type { GitPort as Git } from './ports/git.port.ts';
import type {
  ModelInfo as RunnerModelInfo,
  ModelsResult as RunnerModelsResult,
  RunnerCatalogPort as RunnerCatalog,
  RuntimeInfo as RunnerRuntimeInfo,
} from '@repo/runners/runner.port';

export const createForgeRouter = buildForgeRouter;
export const detectForgeRemote = detectRemote;
export const createGitAdapter = (process: ProcessPort): Git =>
  createGitClient(process, createNodeFs());
export const createRunnerCatalog = buildRunnerCatalog;
export const consolidationPlanOf = buildConsolidationPlan;

export type ConsolidationPlan = MemoryConsolidationPlan;
export type ConsolidationPlanInput = MemoryConsolidationPlanInput;
export type ForgePort = Forge;
export type GitPort = Git;
export type ModelInfo = RunnerModelInfo;
export type ModelsResult = RunnerModelsResult;
export type RunnerCatalogPort = RunnerCatalog;
export type RuntimeInfo = RunnerRuntimeInfo;
