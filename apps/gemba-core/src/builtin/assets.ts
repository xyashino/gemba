import { parseDocument, stringify } from 'yaml';
import { z } from 'zod';
import { linePathOf } from '@repo/line/runtime-paths';
import type { DetectedProject } from '../domain/detect-project.ts';
import { BUILTIN_LINES } from './registry.ts';

const TEMPLATE_RUNNER = 'claude';
const ROOT_HOOK = { timeout: '2m', exec: ['git fetch origin'] };
const WORKTREE_TIMEOUT = '10m';
const templateSchema = z
  .object({
    name: z.string(),
    description: z.string(),
    operators: z
      .record(
        z.string(),
        z
          .object({
            runner: z.string().optional(),
            model: z.string().optional(),
          })
          .passthrough(),
      )
      .optional(),
    stations: z.array(
      z
        .object({
          kind: z.string(),
          exec: z.array(z.string()).optional(),
        })
        .passthrough(),
    ),
  })
  .passthrough();

export type Asset = { path: string; text: string };

export type LineValues = {
  project: Pick<DetectedProject, 'setup' | 'verify'>;
  runner: string;
  hasOrigin: boolean;
};

const lineTextOf = (
  template: string,
  { project, runner, hasOrigin }: LineValues,
): string => {
  const { name, description, ...line } = templateSchema.parse(
    parseDocument(template).toJS(),
  );
  if (runner !== TEMPLATE_RUNNER && line.operators !== undefined) {
    // Template model names are claude's, so another CLI uses its own default.
    for (const [key, agent] of Object.entries(line.operators)) {
      if (agent.runner !== undefined) agent.runner = runner;
      delete agent.model;
      if (Object.keys(agent).length === 0) delete line.operators[key];
    }
    if (Object.keys(line.operators).length === 0) delete line.operators;
  }
  for (const station of line.stations) {
    if (station.kind === 'inspection') station.exec = [...project.verify];
  }
  const needsSetup = project.setup.length > 0;
  const changeover = {
    ...(hasOrigin ? { root: ROOT_HOOK } : {}),
    ...(needsSetup
      ? { worktree: { timeout: WORKTREE_TIMEOUT, exec: project.setup } }
      : {}),
  };
  return stringify(
    {
      name,
      description,
      ...(Object.keys(changeover).length > 0 ? { changeover } : {}),
      ...line,
    },
    { aliasDuplicateObjects: false },
  );
};

export const templateAssets = (values: LineValues): Asset[] =>
  Object.entries(BUILTIN_LINES).map(([name, template]) => ({
    path: linePathOf(name),
    text: lineTextOf(template, values),
  }));
