import { existsSync, readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { CLI_TOKEN_FILE } from '@repo/line/runtime-paths';
import { hostStateDirOf } from '@repo/line/state-dir';
import { EXIT } from '#domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { findDaemon } from '../daemon-link.ts';

export type EndpointOptions = {
  json: boolean;
};

export type RunningEndpoint = {
  state: 'running';
  host: string;
  version: string;
  projectsCount: number;
  port: number;
  url: string;
  token: string;
  eventSeq: number;
};

export type StoppedEndpoint = {
  state: 'stopped';
  host: string;
};

export type EndpointPayload = RunningEndpoint | StoppedEndpoint;

export const runEndpoint = async (
  deps: CliDeps,
  options: EndpointOptions,
): Promise<number> => {
  const link = await findDaemon(deps);
  if (link === null) {
    const payload: StoppedEndpoint = { state: 'stopped', host: hostname() };
    deps.out(
      options.json ? JSON.stringify(payload) : `stopped  ${payload.host}`,
    );
    return EXIT.ok;
  }
  const tokenPath = join(hostStateDirOf(), CLI_TOKEN_FILE);
  const token = existsSync(tokenPath)
    ? readFileSync(tokenPath, 'utf8').trim()
    : '';
  const port = Number(new URL(link.url).port);
  const payload: RunningEndpoint = {
    state: 'running',
    host: link.health.host,
    version: link.health.version,
    projectsCount: link.health.projectsCount,
    port,
    url: link.url,
    token,
    eventSeq: link.health.eventSeq,
  };
  deps.out(
    options.json
      ? JSON.stringify(payload)
      : `running  ${payload.url}  port=${payload.port}  projects=${payload.projectsCount}  seq=${payload.eventSeq}  version=${payload.version}`,
  );
  return EXIT.ok;
};
