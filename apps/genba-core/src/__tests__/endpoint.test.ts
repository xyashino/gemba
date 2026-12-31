import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGitAdapter } from '@repo/cell/probes';
import {
  ADDR_FILE,
  CLI_TOKEN_FILE,
  daemonUrlOf,
} from '@repo/line/runtime-paths';
import { stateDirOf } from '@repo/line/state-dir';
import { createProcessAdapter } from '@repo/os-kit/process/spawn';
import { afterEach, describe, expect, it } from 'vitest';
import { runEndpoint } from '../cli/commands/endpoint.ts';
import type { CliDeps } from '../cli/context.ts';
import { EXIT } from '../domain/exit-codes.ts';

const TOKEN = 'endpoint-secret-token';
const tempDirs: string[] = [];
const activeStops: (() => Promise<void>)[] = [];

const makeGitRepo = (): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'genba-endpoint-')));
  tempDirs.push(dir);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'pipe' });
  mkdirSync(stateDirOf(dir), { recursive: true });
  return dir;
};

const makeDeps = (
  cwd: string,
  out: string[],
  err: string[],
  overrides: Partial<CliDeps> = {},
): CliDeps => {
  const processes = createProcessAdapter();
  return {
    cwd,
    port: null,
    selfCommand: [],
    version: null,
    buildCommit: null,
    sourceDir: null,
    binaryPath: 'genba',
    git: createGitAdapter(processes),
    process: processes,
    catalog: {} as CliDeps['catalog'],
    forgeOf: () => {
      throw new Error('unused');
    },
    out: (text) => out.push(text),
    err: (text) => err.push(text),
    ...overrides,
  };
};

const startStubDaemon = (repoRoot: string, eventSeq = 7, token = TOKEN) => {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (request) => {
      if (request.headers.get('authorization') !== `Bearer ${token}`) {
        return new Response('unauthorized', { status: 401 });
      }
      return Response.json({
        code: 200,
        pid: process.pid,
        repoRoot,
        eventSeq,
        desired: 1,
        crashLoop: false,
        cells: [],
      });
    },
  });
  const port = server.port!;
  activeStops.push(async () => {
    await server.stop(true);
  });
  return { port, url: daemonUrlOf(port) };
};

afterEach(async () => {
  while (activeStops.length > 0) {
    const stop = activeStops.pop();
    if (stop !== undefined) await stop();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe('genba endpoint', () => {
  it('prints running endpoint JSON including token when daemon is running', async () => {
    const repo = makeGitRepo();
    const stateDir = stateDirOf(repo);
    const { port, url } = startStubDaemon(repo, 12);
    writeFileSync(join(stateDir, CLI_TOKEN_FILE), `${TOKEN}\n`);
    writeFileSync(join(stateDir, ADDR_FILE), `${url}\n`);
    const out: string[] = [];
    const err: string[] = [];

    const code = await runEndpoint(makeDeps(repo, out, err), { json: true });

    expect(code).toBe(EXIT.ok);
    expect(err).toEqual([]);
    expect(JSON.parse(out.join('\n'))).toEqual({
      state: 'running',
      repoRoot: repo,
      port,
      url,
      token: TOKEN,
      eventSeq: 12,
    });
  });

  it('omits token in plain text output when daemon is running', async () => {
    const repo = makeGitRepo();
    const stateDir = stateDirOf(repo);
    const { port, url } = startStubDaemon(repo, 5);
    writeFileSync(join(stateDir, CLI_TOKEN_FILE), TOKEN);
    writeFileSync(join(stateDir, ADDR_FILE), url);
    const out: string[] = [];
    const err: string[] = [];

    const code = await runEndpoint(makeDeps(repo, out, err), { json: false });
    const text = out.join('\n');

    expect(code).toBe(EXIT.ok);
    expect(err).toEqual([]);
    expect(text).toContain('running');
    expect(text).toContain(url);
    expect(text).toContain(String(port));
    expect(text).toContain('5');
    expect(text).not.toContain(TOKEN);
  });

  it('reports stopped JSON and never spawns a daemon', async () => {
    const repo = makeGitRepo();
    let spawned = false;
    const out: string[] = [];
    const err: string[] = [];
    const deps = makeDeps(repo, out, err, {
      process: {
        ...createProcessAdapter(),
        spawnDetached: async () => {
          spawned = true;
          return 1;
        },
      },
    });

    const code = await runEndpoint(deps, { json: true });

    expect(code).toBe(EXIT.ok);
    expect(spawned).toBe(false);
    expect(err).toEqual([]);
    expect(JSON.parse(out.join('\n'))).toEqual({
      state: 'stopped',
      repoRoot: repo,
    });
  });

  it('reports stopped plain text when daemon is not running', async () => {
    const repo = makeGitRepo();
    const out: string[] = [];
    const err: string[] = [];

    const code = await runEndpoint(makeDeps(repo, out, err), { json: false });

    expect(code).toBe(EXIT.ok);
    expect(err).toEqual([]);
    expect(out.join('\n')).toContain('stopped');
    expect(out.join('\n')).toContain(repo);
  });
});
