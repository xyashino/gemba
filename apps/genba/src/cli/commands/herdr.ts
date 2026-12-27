import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { writeTextFile } from '@repo/os-kit/fs/write-text';
import { EXIT } from '#domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { CliError } from '../context.ts';

const MOD_NAME = 'genba-auto-rename';
const DEFAULT_LAYOUT = 'main';
const HERDR_APP_BIN = 'herdr-app';
const HERDR_APP_HOME_ENV = 'HERDR_APP_HOME';

const MOD_JSON = `${JSON.stringify(
  {
    place: 'bottom',
    size: 0,
    title: 'Genba Auto Rename',
  },
  null,
  2,
)}\n`;

const MOD_MAIN_JS = `import { View, div } from "gpui-kit";
import { checking, panes, run, spaces, terminals } from "herdr";

const POLL_MS = 2000;
const SPACE_LABEL_KEYS = ["herdr.space", "genba_workspace"];
const TAB_LABEL_KEYS = ["herdr.tab", "genba_tab"];

const labelOf = (term, keys) => {
  const labels = term?.labels;
  if (!labels || typeof labels !== "object") return null;
  for (const key of keys) {
    const value = labels[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
};

export default class GenbaAutoRename extends View {
  constructor() {
    super();
    this.attempted = new Set();
  }

  init(_props, cx) {
    if (checking()) return;
    this.sync();
    cx.timer.every(POLL_MS, () => this.sync());
  }

  sync() {
    if (checking()) return;
    const byAddress = new Map();
    for (const term of terminals()) {
      if (typeof term?.address === "string") {
        byAddress.set(term.address, term);
      }
    }

    const tabToTerms = new Map();
    for (const pane of panes()) {
      if (!pane?.terminal) continue;
      const term = byAddress.get(pane.terminal);
      if (!term || term.labels?.genba !== "true") continue;
      let list = tabToTerms.get(pane.tab);
      if (!list) {
        list = [];
        tabToTerms.set(pane.tab, list);
      }
      list.push(term);
    }

    for (const space of spaces()) {
      let spaceName = null;
      for (const tab of space.tabs ?? []) {
        const terms = tabToTerms.get(tab.id);
        if (!terms || terms.length === 0) continue;

        if (!spaceName) {
          for (const term of terms) {
            spaceName = labelOf(term, SPACE_LABEL_KEYS);
            if (spaceName) break;
          }
        }

        if (!tab.named) {
          let tabName = null;
          for (const term of terms) {
            tabName = labelOf(term, TAB_LABEL_KEYS);
            if (tabName) break;
          }
          this.renameOnce("tab", tab.id, tabName, "tab.rename");
        }
      }

      if (!space.named && spaceName) {
        this.renameOnce("space", space.id, spaceName, "space.rename");
      }
    }
  }

  renameOnce(kind, id, name, command) {
    if (!name) return;
    const key = \`\${kind}:\${id}:\${name}\`;
    if (this.attempted.has(key)) return;
    this.attempted.add(key);
    try {
      run(command, { id, name });
    } catch {
      this.attempted.delete(key);
    }
  }

  render() {
    return div().size(0);
  }
}
`;

const LAYOUT_BLOCK = {
  id: MOD_NAME,
  type: 'block',
  size: { px: 0 },
  content: { mod: MOD_NAME },
};

export type HerdrModCheckResult =
  | { status: 'skipped'; reason: 'dry-run' }
  | { status: 'unavailable' }
  | { status: 'passed'; output: string }
  | { status: 'failed'; exitCode: number; output: string };

export type HerdrInstallModOptions = {
  home?: string;
  layout?: string;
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
  dryRun: boolean;
  check: HerdrModCheckResult;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const appHomeOf = (deps: CliDeps, home?: string): string => {
  if (home !== undefined && home.length > 0) {
    return resolve(deps.cwd, home);
  }
  const envHome = process.env[HERDR_APP_HOME_ENV];
  if (envHome !== undefined && envHome.length > 0) {
    return resolve(envHome);
  }
  return join(homedir(), '.config', 'herdr-app');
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
  if (node.id === MOD_NAME) return true;
  if (isRecord(node.content) && node.content.mod === MOD_NAME) return true;
  if (Array.isArray(node.children)) {
    return node.children.some((child) => hasModBlock(child));
  }
  return false;
};

const readTextIfExists = (path: string): string | null =>
  existsSync(path) ? readFileSync(path, 'utf8') : null;

const runHerdrCheck = async (
  deps: CliDeps,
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

const formatCheckLine = (check: HerdrModCheckResult): string => {
  switch (check.status) {
    case 'skipped':
      return `check: skipped (${check.reason})`;
    case 'unavailable':
      return 'check: skipped (herdr-app not found on PATH)';
    case 'passed':
      return check.output.length > 0
        ? `check: passed (${check.output})`
        : 'check: passed';
    case 'failed':
      return `check: failed (exit ${check.exitCode})${check.output.length > 0 ? `: ${check.output}` : ''}`;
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
      ? 'would add'
      : 'added'
    : 'unchanged';
  return [
    `mod ${modVerb}: ${result.modDir}`,
    `layout ${layoutVerb}: ${result.layoutPath}`,
    formatCheckLine(result.check),
  ].join('\n');
};

export const runHerdrInstallMod = async (
  deps: CliDeps,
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
  if (!existsSync(layoutPath)) {
    throw new CliError(`herdr-app layout file not found: ${layoutPath}`);
  }

  let layout: unknown;
  try {
    layout = JSON.parse(readFileSync(layoutPath, 'utf8'));
  } catch (error) {
    throw new CliError(
      `herdr-app layout file is invalid JSON (${layoutPath}): ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!isRecord(layout) || !Array.isArray(layout.children)) {
    throw new CliError(
      `herdr-app layout file has no root children array: ${layoutPath}`,
    );
  }

  const modDir = join(appHome, 'mods', MOD_NAME);
  const modJsonPath = join(modDir, 'mod.json');
  const mainJsPath = join(modDir, 'main.js');

  const modJsonChanged = readTextIfExists(modJsonPath) !== MOD_JSON;
  const mainJsChanged = readTextIfExists(mainJsPath) !== MOD_MAIN_JS;
  const modChanged = modJsonChanged || mainJsChanged;
  const layoutChanged = !hasModBlock(layout);

  if (!options.dryRun) {
    if (modJsonChanged) {
      await writeTextFile(modJsonPath, MOD_JSON);
    }
    if (mainJsChanged) {
      await writeTextFile(mainJsPath, MOD_MAIN_JS);
    }
    if (layoutChanged) {
      const updated = {
        ...layout,
        children: [...layout.children, LAYOUT_BLOCK],
      };
      await writeTextFile(layoutPath, `${JSON.stringify(updated, null, 2)}\n`);
    }
  }

  const check: HerdrModCheckResult = options.dryRun
    ? { status: 'skipped', reason: 'dry-run' }
    : await runHerdrCheck(deps, modDir);

  const result: HerdrInstallModResult = {
    appHome,
    modDir,
    modJsonPath,
    mainJsPath,
    layoutPath,
    modChanged,
    layoutChanged,
    dryRun: options.dryRun,
    check,
  };

  deps.out(
    options.json ? JSON.stringify(result, null, 2) : formatResult(result),
  );
  return EXIT.ok;
};
