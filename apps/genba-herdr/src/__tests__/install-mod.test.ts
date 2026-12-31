import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProcessPort } from '@repo/os-kit/ports/process.port';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EXIT,
  type InstallModDeps,
  runHerdrInstallMod,
} from '../cli/install-mod.ts';
import { runCli } from '../cli/main.ts';

const tempDirs: string[] = [];

const createAppHome = (
  layout: Record<string, unknown> = {
    id: 'root',
    type: 'row',
    children: [{ id: 'custom-sidebar', type: 'block', size: { px: 200 } }],
  },
  layoutName = 'main',
): string => {
  const appHome = mkdtempSync(join(tmpdir(), 'genba-herdr-app-'));
  tempDirs.push(appHome);
  mkdirSync(join(appHome, 'layouts'), { recursive: true });
  writeFileSync(
    join(appHome, 'layouts', `${layoutName}.json`),
    `${JSON.stringify(layout, null, 2)}\n`,
  );
  return appHome;
};

const depsOf = (
  out: string[],
  err: string[],
  processRun: ProcessPort['run'] = async () => ({
    exitCode: 0,
    stdout: 'check passed\n',
    stderr: '',
  }),
): InstallModDeps => ({
  cwd: tmpdir(),
  process: { run: processRun },
  out: (text) => out.push(text),
  err: (text) => err.push(text),
});

const loadModClass = async (mainJsPath: string) => {
  const source = readFileSync(mainJsPath, 'utf8');
  const rewritten = source
    .replace(
      /import\s+\{\s*View,\s*div\s*\}\s+from\s+['"]gpui-kit['"];/,
      'const { View, div } = globalThis.__genbaTestGpui;',
    )
    .replace(
      /import\s+\{\s*checking,\s*panes,\s*run,\s*spaces,\s*terminals\s*\}\s+from\s+['"]herdr['"];/,
      'const { checking, panes, run, spaces, terminals } = globalThis.__genbaTestHerdr;',
    );
  const url = `data:text/javascript;base64,${Buffer.from(rewritten).toString('base64')}`;
  const mod = (await import(url)) as {
    default: new () => {
      init: (
        props: unknown,
        cx: { timer: { every: (ms: number, fn: () => void) => void } },
      ) => void;
      sync: () => void;
      render: () => unknown;
    };
  };
  return mod.default;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
  delete (globalThis as Record<string, unknown>).__genbaTestGpui;
  delete (globalThis as Record<string, unknown>).__genbaTestHerdr;
  delete process.env.HERDR_APP_HOME;
});

describe('genba-herdr install-mod', () => {
  it('installs mod files and appends 0px layout block on first run', async () => {
    const appHome = createAppHome();
    const out: string[] = [];
    const err: string[] = [];
    const runMock = vi.fn<ProcessPort['run']>(async () => ({
      exitCode: 0,
      stdout: 'check passed\n',
      stderr: '',
    }));

    const code = await runHerdrInstallMod(depsOf(out, err, runMock), {
      home: appHome,
      dryRun: false,
      json: true,
    });

    const modDir = join(appHome, 'mods', 'genba-auto-rename');
    const modJsonPath = join(modDir, 'mod.json');
    const mainJsPath = join(modDir, 'main.js');
    const layoutPath = join(appHome, 'layouts', 'genba.json');
    const modJson = JSON.parse(readFileSync(modJsonPath, 'utf8'));
    const layout = JSON.parse(readFileSync(layoutPath, 'utf8')) as {
      title?: string;
      children: Array<Record<string, unknown>>;
    };
    const shared = JSON.parse(
      readFileSync(join(appHome, 'shared.json'), 'utf8'),
    ) as { layout?: string };

    expect(code).toBe(EXIT.ok);
    expect(layout.title).toBe('Genba');
    expect(shared.layout).toBe('genba');
    expect(modJson).toEqual({
      place: 'bottom',
      size: 0,
      title: 'Genba Auto Rename',
    });
    expect(existsSync(mainJsPath)).toBe(true);
    expect(layout.children).toHaveLength(2);
    expect(layout.children[0]).toEqual({
      id: 'custom-sidebar',
      type: 'block',
      size: { px: 200 },
    });
    expect(layout.children[1]).toEqual({
      id: 'genba-auto-rename',
      type: 'block',
      size: { px: 0 },
      content: { mod: 'genba-auto-rename' },
    });
    expect(runMock).toHaveBeenCalledWith(
      'herdr-app',
      ['check', modDir],
      tmpdir(),
    );
    expect(JSON.parse(out[0] ?? '{}')).toEqual({
      appHome,
      modDir,
      modJsonPath,
      mainJsPath,
      layoutPath,
      modChanged: true,
      layoutChanged: true,
      dryRun: false,
      check: { status: 'passed', output: 'check passed' },
    });
  });

  it('is idempotent on repeat runs and preserves custom layout blocks', async () => {
    const appHome = createAppHome({
      id: 'root',
      type: 'row',
      children: [
        { id: 'sidebar', type: 'block', size: { px: 260 } },
        { id: 'main', type: 'block', content: { tab: 'active' } },
      ],
    });
    const firstOut: string[] = [];
    const secondOut: string[] = [];

    await runHerdrInstallMod(depsOf(firstOut, []), {
      home: appHome,
      dryRun: false,
      json: true,
    });
    const secondCode = await runHerdrInstallMod(depsOf(secondOut, []), {
      home: appHome,
      dryRun: false,
      json: true,
    });

    const layout = JSON.parse(
      readFileSync(join(appHome, 'layouts', 'genba.json'), 'utf8'),
    ) as { children: Array<Record<string, unknown>> };
    expect(secondCode).toBe(EXIT.ok);
    expect(layout.children).toHaveLength(3);
    expect(layout.children[0]).toEqual({
      id: 'sidebar',
      type: 'block',
      size: { px: 260 },
    });
    expect(layout.children[1]).toEqual({
      id: 'main',
      type: 'block',
      content: { tab: 'active' },
    });
    expect(JSON.parse(secondOut[0] ?? '{}')).toMatchObject({
      modChanged: false,
      layoutChanged: false,
      dryRun: false,
    });
  });

  it('updates outdated mod files in place without duplicating a nested layout block', async () => {
    const appHome = createAppHome(
      {
        id: 'root',
        type: 'row',
        children: [
          {
            id: 'nested',
            type: 'column',
            children: [
              {
                id: 'custom-slot',
                type: 'block',
                size: { px: 0 },
                content: { mod: 'genba-auto-rename' },
              },
            ],
          },
        ],
      },
      'genba',
    );
    const modDir = join(appHome, 'mods', 'genba-auto-rename');
    mkdirSync(modDir, { recursive: true });
    writeFileSync(join(modDir, 'main.js'), '// old');
    const out: string[] = [];

    const code = await runHerdrInstallMod(depsOf(out, []), {
      home: appHome,
      dryRun: false,
      json: true,
    });

    const layout = JSON.parse(
      readFileSync(join(appHome, 'layouts', 'genba.json'), 'utf8'),
    ) as { children: Array<Record<string, unknown>> };
    expect(code).toBe(EXIT.ok);
    expect(readFileSync(join(modDir, 'main.js'), 'utf8')).toContain(
      'class GenbaAutoRename',
    );
    expect(layout.children).toHaveLength(1);
    expect(JSON.parse(out[0] ?? '{}')).toMatchObject({
      modChanged: true,
      layoutChanged: false,
    });
  });

  it('previews changes without writing files or running check on --dry-run', async () => {
    const appHome = createAppHome();
    const layoutPath = join(appHome, 'layouts', 'main.json');
    const beforeLayout = readFileSync(layoutPath, 'utf8');
    const out: string[] = [];
    const runMock = vi.fn<ProcessPort['run']>();

    const code = await runHerdrInstallMod(depsOf(out, [], runMock), {
      home: appHome,
      dryRun: true,
      json: true,
    });

    expect(code).toBe(EXIT.ok);
    expect(existsSync(join(appHome, 'mods', 'genba-auto-rename'))).toBe(false);
    expect(readFileSync(layoutPath, 'utf8')).toBe(beforeLayout);
    expect(runMock).not.toHaveBeenCalled();
    expect(JSON.parse(out[0] ?? '{}')).toMatchObject({
      modChanged: true,
      layoutChanged: true,
      dryRun: true,
      check: { status: 'skipped', reason: 'dry-run' },
    });
  });

  it('does not fail installation when herdr-app is unavailable on PATH', async () => {
    const appHome = createAppHome();
    const out: string[] = [];
    const runMock = vi.fn<ProcessPort['run']>(async () => {
      throw new Error('ENOENT');
    });

    const code = await runHerdrInstallMod(depsOf(out, [], runMock), {
      home: appHome,
      dryRun: false,
      json: true,
    });

    expect(code).toBe(EXIT.ok);
    expect(
      existsSync(join(appHome, 'mods', 'genba-auto-rename', 'main.js')),
    ).toBe(true);
    expect(JSON.parse(out[0] ?? '{}')).toMatchObject({
      modChanged: true,
      layoutChanged: true,
      check: { status: 'unavailable' },
    });
  });

  it('fails cleanly with non-zero exit when app home directory is missing', async () => {
    const missing = join(tmpdir(), `genba-missing-herdr-${Date.now()}`);
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['install-mod', '--home', missing],
      depsOf(out, err),
    );

    expect(code).toBe(EXIT.refused);
    expect(err.join('\n')).toContain('herdr-app config directory not found');
    expect(err.join('\n')).toContain(missing);
  });

  it('rejects unknown flags and extra positional args', async () => {
    const out: string[] = [];
    const err: string[] = [];

    expect(await runCli(['install-mod', 'extra'], depsOf(out, err))).toBe(
      EXIT.argument,
    );
    expect(await runCli(['install-mod', '--unknown'], depsOf(out, err))).toBe(
      EXIT.argument,
    );
    expect(await runCli(['unknown'], depsOf(out, err))).toBe(EXIT.argument);
    expect(err.join('\n')).toContain('usage: genba-herdr <command>');
  });

  it('uses HERDR_APP_HOME and --layout when provided', async () => {
    const appHome = createAppHome(
      { id: 'root', type: 'row', children: [] },
      'custom',
    );
    process.env.HERDR_APP_HOME = appHome;
    const out: string[] = [];

    const code = await runCli(
      ['install-mod', '--layout', 'custom', '--json'],
      depsOf(out, []),
    );

    expect(code).toBe(EXIT.ok);
    expect(JSON.parse(out[0] ?? '{}')).toMatchObject({
      appHome,
      layoutPath: join(appHome, 'layouts', 'custom.json'),
      modChanged: true,
      layoutChanged: true,
    });
  });

  it('generates valid mod JavaScript that guards checking and renames unnamed genba spaces and tabs', async () => {
    const appHome = createAppHome();
    await runHerdrInstallMod(depsOf([], []), {
      home: appHome,
      dryRun: false,
      json: false,
    });
    const mainJsPath = join(appHome, 'mods', 'genba-auto-rename', 'main.js');
    const calls: Array<{
      command: string;
      payload: { id: string; name: string };
    }> = [];
    const intervals: number[] = [];
    let isChecking = true;
    let shouldThrowFirst = true;

    (globalThis as Record<string, unknown>).__genbaTestGpui = {
      View: class {},
      div: () => ({ size: () => ({}) }),
    };
    (globalThis as Record<string, unknown>).__genbaTestHerdr = {
      checking: () => isChecking,
      terminals: () => [
        {
          address: 't1',
          labels: {
            genba: 'true',
            'herdr.space': 'ws-primary',
            genba_workspace: 'ws-fallback',
            'herdr.tab': 'tab-primary',
            genba_tab: 'tab-fallback',
          },
        },
        {
          address: 't2',
          labels: {
            genba: 'true',
            genba_workspace: 'ws-from-fallback',
            genba_tab: 'tab-from-fallback',
          },
        },
        {
          address: 't3',
          labels: {
            'herdr.space': 'ignored-space',
            'herdr.tab': 'ignored-tab',
          },
        },
      ],
      panes: () => [
        { tab: 'tab-1', terminal: 't1' },
        { tab: 'tab-2', terminal: 't2' },
        { tab: 'tab-3', terminal: 't3' },
        { tab: 'tab-4', terminal: 't1' },
      ],
      spaces: () => [
        {
          id: 'sp-1',
          named: false,
          tabs: [
            { id: 'tab-1', named: false },
            { id: 'tab-4', named: true },
          ],
        },
        {
          id: 'sp-2',
          named: true,
          tabs: [{ id: 'tab-2', named: false }],
        },
        {
          id: 'sp-3',
          named: false,
          tabs: [{ id: 'tab-3', named: false }],
        },
      ],
      run: (command: string, payload: { id: string; name: string }) => {
        if (shouldThrowFirst) {
          shouldThrowFirst = false;
          throw new Error('transient');
        }
        calls.push({ command, payload });
      },
    };

    const ModClass = await loadModClass(mainJsPath);
    const mod = new ModClass();
    const cx = {
      timer: {
        every: (ms: number, fn: () => void) => {
          intervals.push(ms);
          void fn;
        },
      },
    };

    mod.init({}, cx);
    expect(calls).toEqual([]);
    expect(intervals).toEqual([]);

    isChecking = false;
    mod.init({}, cx);
    expect(intervals).toEqual([2000]);
    expect(calls).toEqual([
      { command: 'space.rename', payload: { id: 'sp-1', name: 'ws-primary' } },
      {
        command: 'tab.rename',
        payload: { id: 'tab-2', name: 'tab-from-fallback' },
      },
    ]);

    mod.sync();
    expect(calls).toEqual([
      { command: 'space.rename', payload: { id: 'sp-1', name: 'ws-primary' } },
      {
        command: 'tab.rename',
        payload: { id: 'tab-2', name: 'tab-from-fallback' },
      },
      { command: 'tab.rename', payload: { id: 'tab-1', name: 'tab-primary' } },
    ]);

    mod.sync();
    expect(calls).toHaveLength(3);
  });

  it('installs sheet-side-genba and switches sheet-side layout slots when --sidebar is set', async () => {
    const appHome = createAppHome({
      id: 'root',
      type: 'row',
      children: [
        {
          id: 'sidebar',
          type: 'block',
          content: { mod: 'sheet-side', props: { part: 'spaces' } },
        },
        {
          id: 'tabs',
          type: 'block',
          content: { mod: 'sheet-tabs' },
        },
      ],
    });
    const out: string[] = [];
    const runMock = vi.fn<ProcessPort['run']>(async () => ({
      exitCode: 0,
      stdout: 'check passed\n',
      stderr: '',
    }));

    const code = await runCli(
      ['install-mod', '--home', appHome, '--sidebar', '--json'],
      depsOf(out, [], runMock),
    );

    const sidebarDir = join(appHome, 'mods', 'sheet-side-genba');
    const tabsDir = join(appHome, 'mods', 'sheet-tabs-genba');
    const dashboardDir = join(appHome, 'mods', 'genba-dashboard');
    const layout = JSON.parse(
      readFileSync(join(appHome, 'layouts', 'genba.json'), 'utf8'),
    ) as { children: Array<Record<string, unknown>> };

    expect(code).toBe(EXIT.ok);
    expect(existsSync(join(sidebarDir, 'mod.json'))).toBe(true);
    expect(existsSync(join(sidebarDir, 'main.js'))).toBe(true);
    expect(existsSync(join(tabsDir, 'mod.json'))).toBe(true);
    expect(existsSync(join(tabsDir, 'main.js'))).toBe(true);
    expect(existsSync(join(dashboardDir, 'mod.json'))).toBe(true);
    expect(existsSync(join(dashboardDir, 'main.js'))).toBe(true);
    expect(existsSync(join(dashboardDir, 'art', 'backdrop-dark.jpg'))).toBe(
      true,
    );
    expect(existsSync(join(dashboardDir, 'art', 'backdrop-light.jpg'))).toBe(
      true,
    );
    expect(existsSync(join(dashboardDir, 'art', 'genba-logo.svg'))).toBe(true);
    expect(existsSync(join(dashboardDir, 'art', 'torii-mon.svg'))).toBe(true);
    expect(readFileSync(join(sidebarDir, 'main.js'), 'utf8')).toContain('現場');
    expect(layout.children[0]).toEqual({
      id: 'sidebar',
      type: 'block',
      content: { mod: 'sheet-side-genba', props: { part: 'spaces' } },
    });
    expect(layout.children[1]).toEqual({
      id: 'tabs',
      type: 'block',
      content: { mod: 'sheet-tabs-genba' },
    });
    expect(layout.children[2]).toEqual({
      id: 'genba-auto-rename',
      type: 'block',
      size: { px: 0 },
      content: { mod: 'genba-auto-rename' },
    });
    expect(JSON.parse(out[0] ?? '{}')).toMatchObject({
      modChanged: true,
      layoutChanged: true,
      sidebarDir,
      sidebarChanged: true,
      sidebarCheck: { status: 'passed', output: 'check passed' },
      tabsDir,
      tabsChanged: true,
      tabsCheck: { status: 'passed', output: 'check passed' },
      dashboardDir,
      dashboardChanged: true,
      dashboardCheck: { status: 'passed', output: 'check passed' },
    });
  });
});
