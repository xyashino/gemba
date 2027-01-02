import { execFileSync, spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGitAdapter } from '@repo/cell/probes';
import { startHostFactory } from '@repo/factory/start';
import { createProcessAdapter } from '@repo/os-kit/process/spawn';
import {
  ADDR_FILE,
  CLI_TOKEN_FILE,
  PORT_ENV,
  daemonUrlOf,
} from '@repo/line/runtime-paths';
import { hostDataDirOf, hostStateDirOf } from '@repo/line/state-dir';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CliDeps } from '../cli/context.ts';
import { runStop } from '../cli/commands/daemon.ts';
import {
  DaemonAuthError,
  PortConflictError,
  ensureDaemon,
  findDaemon,
  resolveProjectOf,
} from '../cli/daemon-link.ts';
import { createCliFactoryClient } from '@repo/factory-client/cli-client';
import type { Project } from '@repo/contracts/projects.contract';

const TOKEN = 'daemon-test-token';
const tempDirs: string[] = [];
const activeStops: (() => Promise<void>)[] = [];
const savedPort = process.env[PORT_ENV];

const setupHostDirs = (): { dataHome: string; stateHome: string } => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'gc-daemon-link-')));
  tempDirs.push(root);
  const dataHome = join(root, 'data');
  const stateHome = join(root, 'state');
  vi.stubEnv('XDG_DATA_HOME', dataHome);
  vi.stubEnv('XDG_STATE_HOME', stateHome);
  mkdirSync(hostDataDirOf(), { recursive: true });
  mkdirSync(hostStateDirOf(), { recursive: true });
  return { dataHome, stateHome };
};

const makeGitRepo = (): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gc-repo-')));
  tempDirs.push(dir);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'pipe' });
  return dir;
};

const makeDeps = (cwd: string, overrides: Partial<CliDeps> = {}): CliDeps => {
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
    out: () => undefined,
    err: () => undefined,
    ...overrides,
  };
};

const startStubDaemon = (projectsCount = 0, token = TOKEN) => {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (request) => {
      if (request.headers.get('authorization') !== `Bearer ${token}`) {
        return new Response('unauthorized', { status: 401 });
      }
      return Response.json({
        code: 200,
        host: 'test-host',
        version: '0.1.0',
        projectsCount,
        pid: process.pid,
        eventSeq: 0,
        desired: 0,
        crashLoop: false,
        cells: [],
      });
    },
  });
  const port = server.port!;
  activeStops.push(async () => {
    await server.stop(true);
  });
  return { server, port, url: daemonUrlOf(port) };
};

const freePort = async (): Promise<number> => {
  const probe = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: () => new Response('ok'),
  });
  const port = probe.port!;
  await probe.stop(true);
  return port;
};

const waitForFile = async (path: string, timeoutMs = 5_000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(path)) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`timed out waiting for ${path}`);
};

const stopFactoryAt = async (url: string, token: string): Promise<void> => {
  const res = await fetch(`${url}/api/v1/shutdown`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`shutdown failed with ${res.status}`);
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
  if (savedPort === undefined) delete process.env[PORT_ENV];
  else process.env[PORT_ENV] = savedPort;
});

describe('daemon-link host discovery', () => {
  it('discovers a running host server via addr file when port is null', async () => {
    const { stateHome } = setupHostDirs();
    const stateDir = hostStateDirOf();
    const { url } = startStubDaemon(2);
    writeFileSync(join(stateDir, CLI_TOKEN_FILE), TOKEN);
    writeFileSync(join(stateDir, ADDR_FILE), `${url}\n`);

    const link = await findDaemon(makeDeps(stateHome));

    expect(link).not.toBeNull();
    expect(link?.url).toBe(url);
    expect(link?.health.host).toBe('test-host');
    expect(link?.health.projectsCount).toBe(2);
  });

  it('returns null when addr file is missing or malformed', async () => {
    const { stateHome } = setupHostDirs();
    const stateDir = hostStateDirOf();
    writeFileSync(join(stateDir, CLI_TOKEN_FILE), TOKEN);

    expect(await findDaemon(makeDeps(stateHome))).toBeNull();

    for (const bad of [
      '',
      'not-a-url',
      'http://example.com:7072',
      'http://127.0.0.1:99999',
    ]) {
      writeFileSync(join(stateDir, ADDR_FILE), bad);
      expect(await findDaemon(makeDeps(stateHome))).toBeNull();
    }
  });

  it('treats a stale addr pointing at a closed port as null and lets ensureDaemon rewrite it', async () => {
    const { stateHome } = setupHostDirs();
    const stateDir = hostStateDirOf();
    const closedPort = await freePort();
    writeFileSync(join(stateDir, CLI_TOKEN_FILE), TOKEN);
    writeFileSync(join(stateDir, ADDR_FILE), daemonUrlOf(closedPort));

    expect(await findDaemon(makeDeps(stateHome))).toBeNull();

    const { url: freshUrl } = startStubDaemon();
    const deps = makeDeps(stateHome, {
      process: {
        ...createProcessAdapter(),
        spawnDetached: async () => {
          writeFileSync(join(stateDir, ADDR_FILE), freshUrl);
          return process.pid;
        },
        isAlive: () => true,
      },
    });

    const link = await ensureDaemon(deps);

    expect(link.url).toBe(freshUrl);
    expect(readFileSync(join(stateDir, ADDR_FILE), 'utf8')).toBe(freshUrl);
  });

  it('prefers explicit port over addr file', async () => {
    const { stateHome } = setupHostDirs();
    const stateDir = hostStateDirOf();
    const explicit = startStubDaemon();
    const closedPort = await freePort();
    writeFileSync(join(stateDir, CLI_TOKEN_FILE), TOKEN);
    writeFileSync(join(stateDir, ADDR_FILE), daemonUrlOf(closedPort));

    const link = await findDaemon(makeDeps(stateHome, { port: explicit.port }));

    expect(link?.url).toBe(explicit.url);
  });

  it('reports token mismatch when a live gc daemon rejects cli-token', async () => {
    const { stateHome } = setupHostDirs();
    const stateDir = hostStateDirOf();
    const dataDir = hostDataDirOf();
    const { port, url } = startStubDaemon(0, 'server-secret-token');
    writeFileSync(join(stateDir, CLI_TOKEN_FILE), 'poisoned-token');
    writeFileSync(join(stateDir, ADDR_FILE), url);
    writeFileSync(join(dataDir, 'daemon.pid'), '4242\n');

    const deps = makeDeps(stateHome, {
      process: {
        ...createProcessAdapter(),
        isAlive: (pid) => pid === 4242,
        commandOf: async (pid) =>
          pid === 4242 ? '/home/user/.local/bin/gc __daemon' : null,
      },
    });

    await expect(findDaemon(deps)).rejects.toThrow(DaemonAuthError);
    await expect(findDaemon(deps)).rejects.toThrow(
      `gc server (pid 4242) on port ${port} rejected cli-token`,
    );
  });

  it('reports port conflict when 401 comes from a non-daemon process', async () => {
    const { stateHome } = setupHostDirs();
    const stateDir = hostStateDirOf();
    const dataDir = hostDataDirOf();
    const { port, url } = startStubDaemon(0, 'other-service-token');
    writeFileSync(join(stateDir, CLI_TOKEN_FILE), TOKEN);
    writeFileSync(join(stateDir, ADDR_FILE), url);
    writeFileSync(join(dataDir, 'daemon.pid'), '5151\n');

    const deps = makeDeps(stateHome, {
      process: {
        ...createProcessAdapter(),
        isAlive: (pid) => pid === 5151,
        commandOf: async () => '/usr/bin/nginx -g daemon off;',
      },
    });

    await expect(findDaemon(deps)).rejects.toThrow(PortConflictError);
    await expect(findDaemon(deps)).rejects.toThrow(
      `another process holds port ${port}`,
    );
  });

  it('stops a live gc daemon via daemon.pid when cli-token is mismatched', async () => {
    const { stateHome } = setupHostDirs();
    const stateDir = hostStateDirOf();
    const dataDir = hostDataDirOf();
    const { url } = startStubDaemon(0, 'server-secret-token');
    writeFileSync(join(stateDir, CLI_TOKEN_FILE), 'poisoned-token');
    writeFileSync(join(stateDir, ADDR_FILE), url);
    writeFileSync(join(dataDir, 'daemon.pid'), '4242\n');

    let alive = true;
    const terminated: number[] = [];
    const out: string[] = [];
    const deps = makeDeps(stateHome, {
      out: (line) => out.push(line),
      process: {
        ...createProcessAdapter(),
        isAlive: (pid) => pid === 4242 && alive,
        commandOf: async (pid) =>
          pid === 4242 ? '/home/user/.local/bin/gc __daemon' : null,
        terminate: (pid) => {
          terminated.push(pid);
          if (pid === 4242) alive = false;
        },
      },
    });

    const code = await runStop(deps);

    expect(code).toBe(0);
    expect(terminated).toEqual([4242]);
    expect(out).toEqual(['gc stopped']);
  });
});

describe('host factory startup and shutdown', () => {
  it('writes mode 0600 addr and cli-token files in host state dir and removes them on shutdown', async () => {
    setupHostDirs();
    const stateDir = hostStateDirOf();
    delete process.env[PORT_ENV];

    const done = startHostFactory({
      selfCommand: ['bun', '--version'],
      cellVerb: '__cell',
    });
    await waitForFile(join(stateDir, ADDR_FILE));

    const url = readFileSync(join(stateDir, ADDR_FILE), 'utf8').trim();
    const token = readFileSync(join(stateDir, CLI_TOKEN_FILE), 'utf8').trim();
    activeStops.push(async () => {
      if (existsSync(join(stateDir, ADDR_FILE)))
        await stopFactoryAt(url, token);
      await done;
    });

    expect(statSync(join(stateDir, ADDR_FILE)).mode & 0o777).toBe(0o600);
    expect(statSync(join(stateDir, CLI_TOKEN_FILE)).mode & 0o777).toBe(0o600);

    const link = await findDaemon(makeDeps(makeGitRepo()));
    expect(link?.url).toBe(url);

    await stopFactoryAt(url, token);
    expect(await done).toBe(0);
    expect(existsSync(join(stateDir, ADDR_FILE))).toBe(false);
    expect(existsSync(join(stateDir, CLI_TOKEN_FILE))).toBe(false);
  });

  it('reclaims a stale daemon.pid held by an unrelated live process', async () => {
    setupHostDirs();
    const stateDir = hostStateDirOf();
    const dataDir = hostDataDirOf();
    const unrelated = spawn(
      process.execPath,
      ['-e', 'setInterval(() => {}, 1000)'],
      {
        stdio: 'ignore',
      },
    );
    activeStops.push(async () => {
      unrelated.kill('SIGKILL');
    });
    writeFileSync(join(dataDir, 'daemon.pid'), `${unrelated.pid}\n`);

    const done = startHostFactory({
      selfCommand: ['bun', '--version'],
      cellVerb: '__cell',
    });
    await waitForFile(join(stateDir, ADDR_FILE));

    const url = readFileSync(join(stateDir, ADDR_FILE), 'utf8').trim();
    const token = readFileSync(join(stateDir, CLI_TOKEN_FILE), 'utf8').trim();
    activeStops.push(async () => {
      if (existsSync(join(stateDir, ADDR_FILE)))
        await stopFactoryAt(url, token);
      await done;
    });

    const link = await findDaemon(makeDeps(stateDir));
    expect(link?.url).toBe(url);

    await stopFactoryAt(url, token);
    expect(await done).toBe(0);
  });
});

describe('resolveProjectOf', () => {
  const projectFixture = (overrides: Partial<Project> = {}): Project => ({
    id: 'proj-1',
    name: 'demo',
    adapter: 'git-forge',
    rootPath: '/tmp/demo',
    maxCells: 1,
    configJson: null,
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z',
    ...overrides,
  });

  const makeProjectsApi = (initial: Project[] = []) => {
    const items = [...initial];
    const created: Array<Record<string, unknown>> = [];
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: async (request) => {
        const url = new URL(request.url);
        if (url.pathname === '/api/v1/projects' && request.method === 'GET') {
          return Response.json({ code: 200, items });
        }
        if (url.pathname === '/api/v1/projects' && request.method === 'POST') {
          const body = (await request.json()) as {
            name: string;
            adapter: 'git-forge' | 'dir';
            rootPath: string;
            maxCells: number;
          };
          created.push(body);
          const project = projectFixture({
            id: `proj-${items.length + 1}`,
            ...body,
          });
          items.push(project);
          return Response.json({ code: 201, project }, { status: 201 });
        }
        return new Response('not found', { status: 404 });
      },
    });
    activeStops.push(async () => {
      await server.stop(true);
    });
    const api = createCliFactoryClient({
      url: daemonUrlOf(server.port!),
      token: TOKEN,
    });
    return { api, items, created };
  };

  it('resolves an explicit project flag by id or name', async () => {
    const { api, created } = makeProjectsApi([
      projectFixture({ id: 'p-123', name: 'alpha', rootPath: '/repos/alpha' }),
    ]);
    const deps = makeDeps(tmpdir());

    expect((await resolveProjectOf(deps, api, 'p-123')).id).toBe('p-123');
    expect((await resolveProjectOf(deps, api, 'alpha')).id).toBe('p-123');
    expect(created).toEqual([]);
  });

  it('throws when an explicit project flag does not match any project', async () => {
    const { api } = makeProjectsApi([]);

    await expect(
      resolveProjectOf(makeDeps(tmpdir()), api, 'missing'),
    ).rejects.toThrow('project "missing" not found');
  });

  it('auto-registers the current git repo by realpath and reuses it on repeat calls', async () => {
    const repo = makeGitRepo();
    const { api, created } = makeProjectsApi([]);
    const deps = makeDeps(repo);

    const first = await resolveProjectOf(deps, api);
    const second = await resolveProjectOf(deps, api);

    expect(first.rootPath).toBe(repo);
    expect(second.id).toBe(first.id);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      adapter: 'git-forge',
      rootPath: repo,
      maxCells: 1,
    });
  });

  it('throws an actionable error when outside a git repo without --project', async () => {
    const outside = realpathSync(mkdtempSync(join(tmpdir(), 'gc-no-git-')));
    tempDirs.push(outside);
    const { api, created } = makeProjectsApi([]);

    await expect(resolveProjectOf(makeDeps(outside), api)).rejects.toThrow(
      'not inside a registered project; pass --project <id> or run gc project add',
    );
    expect(created).toEqual([]);
  });
});
