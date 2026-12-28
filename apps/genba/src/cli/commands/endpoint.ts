import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { CLI_TOKEN_FILE } from '@repo/line/runtime-paths';
import { stateDirOf } from '@repo/line/state-dir';
import { EXIT } from '#domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { repoRootOf } from '../context.ts';
import { findDaemon } from '../daemon-link.ts';

export type EndpointOptions = {
  json: boolean;
};

export type RunningEndpoint = {
  state: 'running';
  repoRoot: string;
  port: number;
  url: string;
  token: string;
  eventSeq: number;
};

export type StoppedEndpoint = {
  state: 'stopped';
  repoRoot: string;
};

export type EndpointPayload = RunningEndpoint | StoppedEndpoint;

export const runEndpoint = async (
  deps: CliDeps,
  options: EndpointOptions,
): Promise<number> => {
  const root = realpathSync(await repoRootOf(deps));
  const link = await findDaemon(deps);
  if (link === null) {
    const payload: StoppedEndpoint = { state: 'stopped', repoRoot: root };
    deps.out(
      options.json ? JSON.stringify(payload) : `stopped  ${payload.repoRoot}`,
    );
    return EXIT.ok;
  }
  const tokenPath = join(stateDirOf(link.health.repoRoot), CLI_TOKEN_FILE);
  const token = existsSync(tokenPath)
    ? readFileSync(tokenPath, 'utf8').trim()
    : '';
  const port = Number(new URL(link.url).port);
  const payload: RunningEndpoint = {
    state: 'running',
    repoRoot: link.health.repoRoot,
    port,
    url: link.url,
    token,
    eventSeq: link.health.eventSeq,
  };
  deps.out(
    options.json
      ? JSON.stringify(payload)
      : `running  ${payload.url}  port=${payload.port}  seq=${payload.eventSeq}`,
  );
  return EXIT.ok;
};
