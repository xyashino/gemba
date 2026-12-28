import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import {
  chmod,
  copyFile,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { EXIT } from '#domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { CliError } from '../context.ts';
import { ensureDaemon, findDaemon } from '../daemon-link.ts';
import { runStop } from './daemon.ts';

export const REPO_ENV = 'GENBA_REPO';
export const RELEASE_API_ENV = 'GENBA_RELEASE_API_URL';
const DEFAULT_RELEASE_API_URL =
  'https://api.github.com/repos/xyashino/genba/releases/latest';
const DEFAULT_RELEASE_PAGE_URL = 'https://github.com/xyashino/genba/releases';
const CHECKSUMS_ASSET = 'SHA256SUMS';
const DEFAULT_BRANCH = 'main';
const ENTRY = 'apps/genba/src/bin.ts';
const BUILT_DIR = 'apps/genba/dist';
const SHORT_SHA = 7;
const BUILT_NAME = process.platform === 'win32' ? 'genba.exe' : 'genba';
const ASSET_BY_TARGET: Record<string, string> = {
  'linux-x64': 'genba-linux-x64',
  'linux-arm64': 'genba-linux-arm64',
  'darwin-arm64': 'genba-darwin-arm64',
  'darwin-x64': 'genba-darwin-x64',
  'win32-x64': 'genba-windows-x64.exe',
};

export type UpdateOptions = {
  repo?: string;
  force: boolean;
  noRestart: boolean;
  check?: boolean;
  json?: boolean;
};

export type UpdateCheckResult = {
  current: string | null;
  latest: string;
  updateAvailable: boolean;
  url: string;
};

type ReleaseAsset = {
  name: string;
  browser_download_url: string;
};

type ReleaseMetadata = {
  tag_name: string;
  html_url?: string;
  assets: ReleaseAsset[];
};

const shortOf = (sha: string): string => sha.slice(0, SHORT_SHA);

const stripTagPrefix = (tag: string): string =>
  tag.startsWith('v') ? tag.slice(1) : tag;

const parseSemver = (
  value: string,
): readonly [number, number, number] | null => {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(value);
  if (match === null) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
};

const isUpdateAvailable = (current: string | null, latest: string): boolean => {
  if (current === null || current === '') return true;
  if (current === latest) return false;
  const cur = parseSemver(current);
  const lat = parseSemver(latest);
  if (cur === null || lat === null) return true;
  for (let i = 0; i < 3; i += 1) {
    if (lat[i]! !== cur[i]!) return lat[i]! > cur[i]!;
  }
  return false;
};

const assetNameForPlatform = (): string => {
  const key = `${process.platform}-${process.arch}`;
  const asset = ASSET_BY_TARGET[key];
  if (asset === undefined) {
    throw new CliError(`unsupported platform for self-update: ${key}`);
  }
  return asset;
};

const releaseApiUrlOf = (): string =>
  process.env[RELEASE_API_ENV] || DEFAULT_RELEASE_API_URL;

const fetchOf = (deps: CliDeps): typeof globalThis.fetch =>
  deps.fetch ?? globalThis.fetch;

const fetchReleaseMetadata = async (
  deps: CliDeps,
): Promise<ReleaseMetadata> => {
  const url = releaseApiUrlOf();
  let response: Response;
  try {
    response = await fetchOf(deps)(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `genba/${deps.version ?? 'dev'}`,
      },
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new CliError(`failed to check latest release: ${reason}`);
  }
  if (!response.ok) {
    throw new CliError(
      `failed to check latest release: HTTP ${response.status} ${response.statusText}`,
    );
  }
  const data = (await response.json()) as Partial<ReleaseMetadata>;
  if (typeof data.tag_name !== 'string' || data.tag_name === '') {
    throw new CliError('invalid release metadata: missing tag_name');
  }
  const assets = Array.isArray(data.assets) ? data.assets : [];
  return {
    tag_name: data.tag_name,
    html_url: typeof data.html_url === 'string' ? data.html_url : undefined,
    assets,
  };
};

const downloadAsset = async (
  deps: CliDeps,
  asset: ReleaseAsset,
  destPath: string,
): Promise<void> => {
  let response: Response;
  try {
    response = await fetchOf(deps)(asset.browser_download_url, {
      headers: {
        'User-Agent': `genba/${deps.version ?? 'dev'}`,
      },
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new CliError(`failed to download ${asset.name}: ${reason}`);
  }
  if (!response.ok) {
    throw new CliError(
      `failed to download ${asset.name}: HTTP ${response.status} ${response.statusText}`,
    );
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  await writeFile(destPath, bytes);
};

const expectedChecksumOf = (
  checksumsText: string,
  assetName: string,
): string => {
  for (const rawLine of checksumsText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === '') continue;
    const match = /^([a-fA-F0-9]{64})\s+\*?(.+)$/.exec(line);
    if (match !== null && match[2] === assetName) {
      return match[1]!.toLowerCase();
    }
  }
  throw new CliError(
    `checksum entry for ${assetName} missing in ${CHECKSUMS_ASSET}`,
  );
};

const verifyChecksum = async (
  filePath: string,
  checksumsPath: string,
  assetName: string,
): Promise<void> => {
  const checksumsText = await readFile(checksumsPath, 'utf8');
  const expected = expectedChecksumOf(checksumsText, assetName);
  const content = await readFile(filePath);
  const actual = createHash('sha256').update(content).digest('hex');
  if (actual !== expected) {
    throw new CliError(
      `checksum mismatch for ${assetName}: expected ${expected}, got ${actual}`,
    );
  }
};

const runCheck = async (deps: CliDeps, json: boolean): Promise<number> => {
  const release = await fetchReleaseMetadata(deps);
  const latest = stripTagPrefix(release.tag_name);
  const current = deps.version ?? null;
  const updateAvailable = isUpdateAvailable(current, latest);
  const url =
    release.html_url ?? `${DEFAULT_RELEASE_PAGE_URL}/tag/${release.tag_name}`;
  const result: UpdateCheckResult = { current, latest, updateAvailable, url };
  if (json) {
    deps.out(JSON.stringify(result));
    return EXIT.ok;
  }
  if (updateAvailable) {
    deps.out(`update available: ${current ?? 'unknown'} -> ${latest} (${url})`);
    return EXIT.ok;
  }
  deps.out(`genba is already up to date (${latest})`);
  return EXIT.ok;
};

const runChecked = async (
  deps: CliDeps,
  command: string,
  args: readonly string[],
  cwd: string,
  failure: string,
): Promise<string> => {
  const result = await deps.process.run(command, args, cwd);
  if (result.exitCode !== 0) {
    throw new CliError(
      `${failure}: ${(result.stderr || result.stdout).trim()}`,
    );
  }
  return result.stdout.trim();
};

const sourceOf = (deps: CliDeps, repo: string | undefined): string => {
  const source = repo === undefined ? deps.sourceDir : resolve(deps.cwd, repo);
  if (source === null) {
    throw new CliError(
      'cannot find the Genba checkout: pass --repo <path> or set GENBA_REPO',
    );
  }
  if (!existsSync(join(source, ENTRY))) {
    throw new CliError(
      `${source} is not a Genba checkout (${ENTRY} is missing): pass --repo <path> to the Genba checkout`,
    );
  }
  return source;
};

const assertReadyToUpdate = async (
  deps: CliDeps,
  source: string,
  force: boolean,
): Promise<void> => {
  const status = await runChecked(
    deps,
    'git',
    ['status', '--porcelain'],
    source,
    'cannot read the Genba checkout status',
  );
  if (status !== '') {
    throw new CliError(
      `${source} has uncommitted changes: commit or stash them, then run genba update again`,
    );
  }
  const branch = await runChecked(
    deps,
    'git',
    ['rev-parse', '--abbrev-ref', 'HEAD'],
    source,
    'cannot read the Genba checkout branch',
  );
  if (branch !== DEFAULT_BRANCH && !force) {
    throw new CliError(
      `${source} is on ${branch}, not ${DEFAULT_BRANCH}: check out ${DEFAULT_BRANCH} or pass --force`,
    );
  }
};

const replaceBinary = async (
  deps: CliDeps,
  built: string,
  target: string,
): Promise<void> => {
  if (deps.installBinary !== undefined) {
    await deps.installBinary(built, target);
    return;
  }
  const staged = `${target}.new`;
  await copyFile(built, staged);
  if (process.platform !== 'win32') {
    await chmod(staged, 0o755);
    await rename(staged, target);
    return;
  }
  const backup = `${target}.old`;
  await rm(backup, { force: true }).catch(() => undefined);
  if (existsSync(target)) await rename(target, backup);
  try {
    await rename(staged, target);
  } catch (error) {
    if (existsSync(backup) && !existsSync(target)) {
      await rename(backup, target);
    }
    throw error;
  }
  await rm(backup, { force: true }).catch(() => undefined);
};

const withRecovery = async <T>(
  step: Promise<T>,
  recovery: string,
): Promise<T> => {
  try {
    return await step;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new CliError(`${reason}\n${recovery}`);
  }
};

const runningDaemonOf = async (deps: CliDeps) => {
  const inRepo = await deps.process.run(
    'git',
    ['rev-parse', '--git-dir'],
    deps.cwd,
  );
  return inRepo.exitCode === 0 ? findDaemon(deps) : null;
};

const reloadDaemon = async (
  deps: CliDeps,
  { force, noRestart }: Pick<UpdateOptions, 'force' | 'noRestart'>,
): Promise<void> => {
  if (noRestart) {
    deps.out(
      'if a daemon is running, restart it to load this binary: `genba stop && genba start`',
    );
    return;
  }
  const link = await withRecovery(
    runningDaemonOf(deps),
    'binary updated, daemon state unknown: run `genba doctor`',
  );
  if (link === null) return;
  const busy = link.health.cells.filter((cell) => cell.state === 'running');
  if (busy.length > 0 && !force) {
    deps.err(
      `active cell(s) ${busy.map((cell) => cell.cellId).join(', ')} still run the previous binary: once idle, run \`genba stop && genba start\``,
    );
    return;
  }
  const { desired } = link.health;
  await withRecovery(
    runStop(deps),
    'binary updated, daemon still runs the previous binary: run `genba stop && genba start`',
  );
  const { api } = await withRecovery(
    ensureDaemon(deps),
    `binary updated, daemon stopped, restart failed: run \`genba start ${desired}\``,
  );
  await withRecovery(
    api.request('POST', '/cells/scale', { count: desired }),
    `binary updated, daemon running, scale failed: run \`genba scale ${desired}\``,
  );
  deps.out(`genba restarted with ${desired} cell(s)`);
};

const runReleaseUpdate = async (
  deps: CliDeps,
  { force, noRestart }: Pick<UpdateOptions, 'force' | 'noRestart'>,
): Promise<number> => {
  const assetName = assetNameForPlatform();
  const release = await fetchReleaseMetadata(deps);
  const latest = stripTagPrefix(release.tag_name);
  if (deps.version && latest === deps.version && !force) {
    deps.out(`genba is already up to date (${latest})`);
    return EXIT.ok;
  }
  const binaryAsset = release.assets.find((asset) => asset.name === assetName);
  if (binaryAsset === undefined) {
    throw new CliError(
      `release ${release.tag_name} does not contain asset ${assetName}`,
    );
  }
  const checksumAsset = release.assets.find(
    (asset) => asset.name === CHECKSUMS_ASSET,
  );
  if (checksumAsset === undefined) {
    throw new CliError(
      `release ${release.tag_name} does not contain ${CHECKSUMS_ASSET}`,
    );
  }
  const tempDir = await mkdtemp(join(tmpdir(), 'genba-update-'));
  try {
    const binaryFile = join(tempDir, assetName);
    const checksumsFile = join(tempDir, CHECKSUMS_ASSET);
    await downloadAsset(deps, binaryAsset, binaryFile);
    await downloadAsset(deps, checksumAsset, checksumsFile);
    await verifyChecksum(binaryFile, checksumsFile, assetName);
    await replaceBinary(deps, binaryFile, deps.binaryPath);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
  deps.out(`genba updated to ${latest}: ${deps.binaryPath}`);
  await reloadDaemon(deps, { force, noRestart });
  return EXIT.ok;
};

export const runUpdate = async (
  deps: CliDeps,
  { repo, force, noRestart, check = false, json = false }: UpdateOptions,
): Promise<number> => {
  if (check) {
    return runCheck(deps, json);
  }
  if (deps.buildCommit === null) {
    throw new CliError(
      'genba update only replaces compiled binaries: run `bun run build && node scripts/install.mjs` in the Genba checkout',
    );
  }
  if (repo === undefined && deps.sourceDir === null) {
    return runReleaseUpdate(deps, { force, noRestart });
  }
  const source = sourceOf(deps, repo);
  await assertReadyToUpdate(deps, source, force);
  await runChecked(
    deps,
    'git',
    ['pull', '--ff-only'],
    source,
    'git pull --ff-only failed',
  );
  const head = await runChecked(
    deps,
    'git',
    ['rev-parse', 'HEAD'],
    source,
    'cannot read HEAD',
  );
  if (head === deps.buildCommit && !force) {
    deps.out(`genba is already up to date (${shortOf(head)})`);
    return EXIT.ok;
  }
  await runChecked(
    deps,
    'bun',
    ['install', '--frozen-lockfile'],
    source,
    'bun install --frozen-lockfile failed',
  );
  await runChecked(
    deps,
    'bun',
    ['run', 'build'],
    source,
    'bun run build failed',
  );
  const built = join(source, BUILT_DIR, BUILT_NAME);
  if (!existsSync(built)) {
    throw new CliError(`the build did not produce ${built}`);
  }
  await replaceBinary(deps, built, deps.binaryPath);
  deps.out(`genba updated to ${shortOf(head)}: ${deps.binaryPath}`);
  await reloadDaemon(deps, { force, noRestart });
  return EXIT.ok;
};
