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
import { hostStateDirOf } from '@repo/line/state-dir';
import { createProcessAdapter } from '@repo/os-kit/process/spawn';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runEndpoint } from '../cli/commands/endpoint.ts';
import type { CliDeps } from '../cli/context.ts';
import { EXIT } from '../domain/exit-codes.ts';

const TOKEN = 'endpoint-secret-token';
const tempDirs: string[] = [];
const activeStops: (() => Promise<void>)[] = [];

const setupStateHome = (): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gc-endpoint-')));
  tempDirs.push(dir);
  vi.stubEnv('XDG_STATE_HOME', dir);
  mkdirSync(hostStateDirOf(), { recursive: true });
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
    binaryPath: 'gc',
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

const startStubDaemon = (eventSeq = 7, projectsCount = 2, token = TOKEN) => {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (request) => {
      if (request.headers.get('authorization') !== `Bearer ${token}`) {
        return new Response('unauthorized', { status: 401 });
      }
      return Response.json({
        code: 200,
        host: 'vps-host',
        version: '0.1.0',
        projectsCount,
        pid: process.pid,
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
  vi.unstubAllEnvs();
});

describe('gc __endpoint', () => {
  it('prints running endpoint JSON including token when server is running', async () => {
    const stateHome = setupStateHome();
    const stateDir = hostStateDirOf();
    const { port, url } = startStubDaemon(12, 3);
    writeFileSync(join(stateDir, CLI_TOKEN_FILE), `${TOKEN}\n`);
    writeFileSync(join(stateDir, ADDR_FILE), `${url}\n`);
    const out: string[] = [];
    const err: string[] = [];

    const code = await runEndpoint(makeDeps(stateHome, out, err), {
      json: true,
    });

    expect(code).toBe(EXIT.ok);
    expect(err).toEqual([]);
    expect(JSON.parse(out.join('\n'))).toEqual({
      state: 'running',
      host: 'vps-host',
      version: '0.1.0',
      projectsCount: 3,
      port,
      url,
      token: TOKEN,
      eventSeq: 12,
    });
  });

  it('omits token in plain text output when server is running', async () => {
    const stateHome = setupStateHome();
    const stateDir = hostStateDirOf();
    const { port, url } = startStubDaemon(5, 2);
    writeFileSync(join(stateDir, CLI_TOKEN_FILE), TOKEN);
    writeFileSync(join(stateDir, ADDR_FILE), url);
    const out: string[] = [];
    const err: string[] = [];

    const code = await runEndpoint(makeDeps(stateHome, out, err), {
      json: false,
    });
    const text = out.join('\n');

    expect(code).toBe(EXIT.ok);
    expect(err).toEqual([]);
    expect(text).toContain('running');
    expect(text).toContain(url);
    expect(text).toContain(String(port));
    expect(text).toContain('projects=2');
    expect(text).toContain('seq=5');
    expect(text).not.toContain(TOKEN);
  });

  it('reports stopped JSON and never spawns a server', async () => {
    const stateHome = setupStateHome();
    let spawned = false;
    const out: string[] = [];
    const err: string[] = [];
    const deps = makeDeps(stateHome, out, err, {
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
    const parsed = JSON.parse(out.join('\n')) as {
      state: string;
      host: string;
    };
    expect(parsed.state).toBe('stopped');
    expect(parsed.host.length).toBeGreaterThan(0);
  });

  it('reports stopped plain text when server is not running', async () => {
    const stateHome = setupStateHome();
    const out: string[] = [];
    const err: string[] = [];

    const code = await runEndpoint(makeDeps(stateHome, out, err), {
      json: false,
    });

    expect(code).toBe(EXIT.ok);
    expect(err).toEqual([]);
    expect(out.join('\n')).toContain('stopped');
  });
});
