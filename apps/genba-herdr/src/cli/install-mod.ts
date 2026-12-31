import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { writeTextFile } from '@repo/os-kit/fs/write-text';
import type { ProcessPort } from '@repo/os-kit/ports/process.port';
import {
  AUTO_RENAME_MOD_FILES,
  AUTO_RENAME_MOD_NAME,
  DASHBOARD_MOD_FILES,
  DASHBOARD_MOD_NAME,
  SHIPPED_SIDEBAR_MOD_NAME,
  SHIPPED_TABS_MOD_NAME,
  SIDEBAR_MOD_FILES,
  SIDEBAR_MOD_NAME,
  TABS_MOD_FILES,
  TABS_MOD_NAME,
} from '../mods.ts';
import type { ModFileContent } from '../mods.ts';

export const EXIT = { ok: 0, refused: 1, argument: 2 } as const;

const DEFAULT_LAYOUT = 'genba';
const BASE_LAYOUT = 'main';
const HERDR_APP_BIN = 'herdr-app';
const HERDR_APP_HOME_ENV = 'HERDR_APP_HOME';

const LAYOUT_BLOCK = {
  id: AUTO_RENAME_MOD_NAME,
  type: 'block',
  size: { px: 0 },
  content: { mod: AUTO_RENAME_MOD_NAME },
};

export class CliError extends Error {
  readonly code: number;

  constructor(message: string, code: number = EXIT.refused) {
    super(message);
    this.name = 'CliError';
    this.code = code;
  }
}

export type InstallModDeps = {
  cwd: string;
  process: Pick<ProcessPort, 'run'>;
  out: (text: string) => void;
  err: (text: string) => void;
};

export type HerdrModCheckResult =
  | { status: 'skipped'; reason: 'dry-run' }
  | { status: 'unavailable' }
  | { status: 'passed'; output: string }
  | { status: 'failed'; exitCode: number; output: string };

export type HerdrInstallModOptions = {
  home?: string;
  layout?: string;
  sidebar?: boolean;
  dryRun: boolean;
  json: boolean;
};

export type HerdrInstallModResult = {
  appHome: string;
  modDir: string;
  modJsonPath: string;
  mainJsPath: string;
  layoutPath: string;
  modChanged: boolean;
  layoutChanged: boolean;
  sidebarDir?: string;
  sidebarChanged?: boolean;
  tabsDir?: string;
  tabsChanged?: boolean;
  dashboardDir?: string;
  dashboardChanged?: boolean;
  dryRun: boolean;
  check: HerdrModCheckResult;
  sidebarCheck?: HerdrModCheckResult;
  tabsCheck?: HerdrModCheckResult;
  dashboardCheck?: HerdrModCheckResult;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const appHomeOf = (deps: InstallModDeps, home?: string): string => {
  if (home !== undefined && home.length > 0) {
    return resolve(deps.cwd, home);
  }
  const envHome = process.env[HERDR_APP_HOME_ENV];
  if (envHome !== undefined && envHome.length > 0) {
    return resolve(envHome);
  }
  const defaultHome = join(homedir(), '.config', 'herdr-app');
  if (process.platform === 'win32' && !existsSync(defaultHome)) {
    const appData = process.env.APPDATA;
    if (appData !== undefined && appData.length > 0) {
      const winHome = join(appData, 'herdr-app');
      if (existsSync(winHome)) return winHome;
    }
  }
  return defaultHome;
};

const layoutNameOf = (layout?: string): string => {
  const name = layout === undefined || layout === '' ? DEFAULT_LAYOUT : layout;
  if (
    name.includes('/') ||
    name.includes('\\') ||
    name === '.' ||
    name === '..'
  ) {
    throw new CliError(`invalid herdr-app layout name: ${name}`);
  }
  return name;
};

const hasModBlock = (node: unknown): boolean => {
  if (!isRecord(node)) return false;
  if (node.id === AUTO_RENAME_MOD_NAME) return true;
  if (isRecord(node.content) && node.content.mod === AUTO_RENAME_MOD_NAME) {
    return true;
  }
  if (Array.isArray(node.children)) {
    return node.children.some((child) => hasModBlock(child));
  }
  return false;
};

const replaceSidebarMod = (
  node: unknown,
): { value: unknown; changed: boolean } => {
  if (Array.isArray(node)) {
    let changed = false;
    const value = node.map((item) => {
      const next = replaceSidebarMod(item);
      if (next.changed) changed = true;
      return next.value;
    });
    return { value, changed };
  }
  if (!isRecord(node)) {
    return { value: node, changed: false };
  }
  let changed = false;
  const next: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(node)) {
    if (key === 'mod' && entry === SHIPPED_SIDEBAR_MOD_NAME) {
      next[key] = SIDEBAR_MOD_NAME;
      changed = true;
    } else if (key === 'mod' && entry === SHIPPED_TABS_MOD_NAME) {
      next[key] = TABS_MOD_NAME;
      changed = true;
    } else {
      const updated = replaceSidebarMod(entry);
      next[key] = updated.value;
      if (updated.changed) changed = true;
    }
  }
  return { value: next, changed };
};

const readTextIfExists = (path: string): string | null =>
  existsSync(path) ? readFileSync(path, 'utf8') : null;

const readBytesIfExists = (path: string): Buffer | null =>
  existsSync(path) ? readFileSync(path) : null;

const syncModFiles = async (
  modDir: string,
  files: Record<string, ModFileContent>,
  dryRun: boolean,
): Promise<boolean> => {
  let changed = false;
  for (const [fileName, content] of Object.entries(files)) {
    const filePath = join(modDir, fileName);
    if (typeof content === 'string') {
      if (readTextIfExists(filePath) !== content) {
        changed = true;
        if (!dryRun) {
          await writeTextFile(filePath, content);
        }
      }
      continue;
    }
    const existing = readBytesIfExists(filePath);
    const nextBytes = Buffer.from(content);
    if (existing === null || !existing.equals(nextBytes)) {
      changed = true;
      if (!dryRun) {
        mkdirSync(dirname(filePath), { recursive: true });
        writeFileSync(filePath, nextBytes);
      }
    }
  }
  return changed;
};

const runHerdrCheck = async (
  deps: InstallModDeps,
  modDir: string,
): Promise<HerdrModCheckResult> => {
  let result: { exitCode: number; stdout: string; stderr: string };
  try {
    result = await deps.process.run(HERDR_APP_BIN, ['check', modDir], deps.cwd);
  } catch {
    return { status: 'unavailable' };
  }
  if (result.exitCode === 127) {
    return { status: 'unavailable' };
  }
  const output = `${result.stdout}${result.stderr}`.trim();
  if (result.exitCode === 0) {
    return { status: 'passed', output };
  }
  return { status: 'failed', exitCode: result.exitCode, output };
};

const formatCheckLine = (label: string, check: HerdrModCheckResult): string => {
  switch (check.status) {
    case 'skipped':
      return `${label}: skipped (${check.reason})`;
    case 'unavailable':
      return `${label}: skipped (herdr-app not found on PATH)`;
    case 'passed':
      return check.output.length > 0
        ? `${label}: passed (${check.output})`
        : `${label}: passed`;
    case 'failed':
      return `${label}: failed (exit ${check.exitCode})${check.output.length > 0 ? `: ${check.output}` : ''}`;
  }
};

const formatResult = (result: HerdrInstallModResult): string => {
  const modVerb = result.modChanged
    ? result.dryRun
      ? 'would write'
      : 'wrote'
    : 'unchanged';
  const layoutVerb = result.layoutChanged
    ? result.dryRun
      ? 'would update'
      : 'updated'
    : 'unchanged';
  const lines = [`mod ${modVerb}: ${result.modDir}`];
  if (result.sidebarDir !== undefined) {
    const sidebarVerb = result.sidebarChanged
      ? result.dryRun
        ? 'would write'
        : 'wrote'
      : 'unchanged';
    lines.push(`sidebar ${sidebarVerb}: ${result.sidebarDir}`);
  }
  if (result.tabsDir !== undefined) {
    const tabsVerb = result.tabsChanged
      ? result.dryRun
        ? 'would write'
        : 'wrote'
      : 'unchanged';
    lines.push(`tabs ${tabsVerb}: ${result.tabsDir}`);
  }
  if (result.dashboardDir !== undefined) {
    const dashboardVerb = result.dashboardChanged
      ? result.dryRun
        ? 'would write'
        : 'wrote'
      : 'unchanged';
    lines.push(`dashboard ${dashboardVerb}: ${result.dashboardDir}`);
  }
  lines.push(`layout ${layoutVerb}: ${result.layoutPath}`);
  lines.push(formatCheckLine('check', result.check));
  if (result.sidebarCheck !== undefined) {
    lines.push(formatCheckLine('sidebar check', result.sidebarCheck));
  }
  if (result.tabsCheck !== undefined) {
    lines.push(formatCheckLine('tabs check', result.tabsCheck));
  }
  if (result.dashboardCheck !== undefined) {
    lines.push(formatCheckLine('dashboard check', result.dashboardCheck));
  }
  return lines.join('\n');
};

const syncSharedLayout = async (
  appHome: string,
  layoutName: string,
  dryRun: boolean,
): Promise<void> => {
  const sharedPath = join(appHome, 'shared.json');
  const raw = readTextIfExists(sharedPath);
  let data: Record<string, unknown> = {};
  if (raw !== null) {
    try {
      const parsed = JSON.parse(raw);
      if (isRecord(parsed)) data = parsed;
    } catch {
      return;
    }
  }
  if (data.layout === layoutName) return;
  if (!dryRun) {
    await writeTextFile(
      sharedPath,
      `${JSON.stringify({ ...data, layout: layoutName })}\n`,
    );
  }
};

export const runHerdrInstallMod = async (
  deps: InstallModDeps,
  options: HerdrInstallModOptions,
): Promise<number> => {
  const appHome = appHomeOf(deps, options.home);
  if (!existsSync(appHome)) {
    throw new CliError(
      `herdr-app config directory not found: ${appHome} (pass --home <dir> or set ${HERDR_APP_HOME_ENV})`,
    );
  }

  const layoutName = layoutNameOf(options.layout);
  const layoutPath = join(appHome, 'layouts', `${layoutName}.json`);
  const seedFromBase =
    !existsSync(layoutPath) &&
    layoutName === DEFAULT_LAYOUT &&
    existsSync(join(appHome, 'layouts', `${BASE_LAYOUT}.json`));
  const sourceLayoutPath = seedFromBase
    ? join(appHome, 'layouts', `${BASE_LAYOUT}.json`)
    : layoutPath;
  if (!existsSync(sourceLayoutPath)) {
    throw new CliError(`herdr-app layout file not found: ${layoutPath}`);
  }

  let layout: unknown;
  try {
    layout = JSON.parse(readFileSync(sourceLayoutPath, 'utf8'));
  } catch (error) {
    throw new CliError(
      `herdr-app layout file is invalid JSON (${sourceLayoutPath}): ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!isRecord(layout) || !Array.isArray(layout.children)) {
    throw new CliError(
      `herdr-app layout file has no root children array: ${sourceLayoutPath}`,
    );
  }

  const modDir = join(appHome, 'mods', AUTO_RENAME_MOD_NAME);
  const modJsonPath = join(modDir, 'mod.json');
  const mainJsPath = join(modDir, 'main.js');
  const modChanged = await syncModFiles(
    modDir,
    AUTO_RENAME_MOD_FILES,
    options.dryRun,
  );

  const installSidebar = options.sidebar === true;
  const sidebarDir = installSidebar
    ? join(appHome, 'mods', SIDEBAR_MOD_NAME)
    : undefined;
  const sidebarChanged =
    sidebarDir !== undefined
      ? await syncModFiles(sidebarDir, SIDEBAR_MOD_FILES, options.dryRun)
      : undefined;
  const tabsDir = installSidebar
    ? join(appHome, 'mods', TABS_MOD_NAME)
    : undefined;
  const tabsChanged =
    tabsDir !== undefined
      ? await syncModFiles(tabsDir, TABS_MOD_FILES, options.dryRun)
      : undefined;
  const dashboardDir = installSidebar
    ? join(appHome, 'mods', DASHBOARD_MOD_NAME)
    : undefined;
  const dashboardChanged =
    dashboardDir !== undefined
      ? await syncModFiles(dashboardDir, DASHBOARD_MOD_FILES, options.dryRun)
      : undefined;

  let nextLayout: Record<string, unknown> = seedFromBase
    ? { title: 'Genba', ...layout }
    : layout;
  let layoutChanged = seedFromBase;
  if (!hasModBlock(nextLayout)) {
    nextLayout = {
      ...nextLayout,
      children: [...(nextLayout.children as unknown[]), LAYOUT_BLOCK],
    };
    layoutChanged = true;
  }
  if (installSidebar) {
    const replaced = replaceSidebarMod(nextLayout);
    if (replaced.changed) {
      nextLayout = replaced.value as Record<string, unknown>;
      layoutChanged = true;
    }
  }
  if (layoutChanged && !options.dryRun) {
    await writeTextFile(layoutPath, `${JSON.stringify(nextLayout, null, 2)}\n`);
  }
  if (layoutName === DEFAULT_LAYOUT) {
    await syncSharedLayout(appHome, layoutName, options.dryRun);
  }

  const check: HerdrModCheckResult = options.dryRun
    ? { status: 'skipped', reason: 'dry-run' }
    : await runHerdrCheck(deps, modDir);
  const sidebarCheck: HerdrModCheckResult | undefined =
    sidebarDir !== undefined
      ? options.dryRun
        ? { status: 'skipped', reason: 'dry-run' }
        : await runHerdrCheck(deps, sidebarDir)
      : undefined;
  const tabsCheck: HerdrModCheckResult | undefined =
    tabsDir !== undefined
      ? options.dryRun
        ? { status: 'skipped', reason: 'dry-run' }
        : await runHerdrCheck(deps, tabsDir)
      : undefined;
  const dashboardCheck: HerdrModCheckResult | undefined =
    dashboardDir !== undefined
      ? options.dryRun
        ? { status: 'skipped', reason: 'dry-run' }
        : await runHerdrCheck(deps, dashboardDir)
      : undefined;

  const result: HerdrInstallModResult = {
    appHome,
    modDir,
    modJsonPath,
    mainJsPath,
    layoutPath,
    modChanged,
    layoutChanged,
    ...(sidebarDir !== undefined ? { sidebarDir, sidebarChanged } : {}),
    ...(tabsDir !== undefined ? { tabsDir, tabsChanged } : {}),
    ...(dashboardDir !== undefined ? { dashboardDir, dashboardChanged } : {}),
    dryRun: options.dryRun,
    check,
    ...(sidebarCheck !== undefined ? { sidebarCheck } : {}),
    ...(tabsCheck !== undefined ? { tabsCheck } : {}),
    ...(dashboardCheck !== undefined ? { dashboardCheck } : {}),
  };

  deps.out(
    options.json ? JSON.stringify(result, null, 2) : formatResult(result),
  );
  return EXIT.ok;
};
