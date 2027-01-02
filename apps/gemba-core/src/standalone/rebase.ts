import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { outgoingFindings } from '@repo/cell/domain/outgoing';
import { checksOfLine } from '@repo/line/line';
import { WORKTREES_DIR } from '@repo/line/runtime-paths';
import { describeFindings } from '@repo/line/secrets';
import { manifestOf, repoRootOf } from '../cli/context.ts';
import type { CliDeps } from '../cli/context.ts';
import { submitAndFollowOrder } from '../cli/commands/orders.ts';
import { herdrCheck } from '../cli/services/doctor-env-probes.ts';
import { EXIT } from '../domain/exit-codes.ts';
import {
  conflictOrderOf,
  dryRunEntry,
  resolveRebaseLine,
  resolveTargets,
} from './rebase-setup.ts';
import type { ResolvedLine, TargetPr } from './rebase-setup.ts';

export type RebaseOptions = {
  line?: string;
  dryRun: boolean;
  json: boolean;
};

export type RebaseOutcomeKind =
  'rebased-clean' | 'rebased-agent' | 'would-rebase' | 'skipped' | 'failed';

export type RebaseEntry = {
  pr: number;
  slug?: string;
  branch: string;
  baseBranch: string;
  status: RebaseOutcomeKind;
  reason?: string;
  url?: string;
};

export type RebaseReport = {
  dryRun: boolean;
  entries: RebaseEntry[];
};

type HerdrState = {
  checked: boolean;
  ok: boolean;
};

const runCommands = async (
  deps: CliDeps,
  cwd: string,
  commands: readonly string[],
  label: string,
): Promise<string | null> => {
  for (const command of commands) {
    const result = await deps.process.run('sh', ['-c', command], cwd);
    if (result.exitCode !== 0) {
      return `${label} failed: ${command}`;
    }
  }
  return null;
};

const ensureHerdrRunning = async (
  deps: CliDeps,
  root: string,
  state: HerdrState,
): Promise<boolean> => {
  if (!state.checked) {
    const check = await herdrCheck(deps, root);
    state.checked = true;
    state.ok = check.level !== 'fail';
  }
  return state.ok;
};

const linesFrom = (stdout: string): string[] =>
  stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

const rebaseTarget = async (
  deps: CliDeps,
  root: string,
  resolved: ResolvedLine,
  { slug, issueNumber, issueUrl, info }: TargetPr,
  explicit: boolean,
  herdrState: HerdrState,
): Promise<RebaseEntry> => {
  const base = {
    pr: info.number,
    ...(slug === undefined ? {} : { slug }),
    branch: info.headBranch,
    baseBranch: info.baseBranch,
    url: info.url,
  };
  if (info.state !== 'open') {
    return { ...base, status: 'skipped', reason: `PR is ${info.state}` };
  }
  if (!explicit && info.mergeable !== 'conflicting') {
    return {
      ...base,
      status: 'skipped',
      reason:
        info.mergeable === 'mergeable' ? 'no conflicts' : 'mergeable unknown',
    };
  }

  await deps.git.fetch(root, info.baseBranch);
  await deps.git.fetch(root, info.headBranch);
  const baseRef = `origin/${info.baseBranch}`;
  const headRef = `origin/${info.headBranch}`;
  const revParse = await deps.process.run('git', ['rev-parse', headRef], root);
  const replacesSha =
    revParse.exitCode === 0 && revParse.stdout.trim() !== ''
      ? revParse.stdout.trim()
      : info.headSha;

  const { behind } = await deps.git.aheadBehind(root, baseRef, headRef);
  if (behind === 0 && info.mergeable !== 'conflicting') {
    return { ...base, status: 'skipped', reason: 'up to date' };
  }

  const rebaseSlug = `rebase-pr-${info.number}`;
  const worktree = join(root, WORKTREES_DIR, rebaseSlug);
  if (existsSync(worktree)) {
    await deps.git.worktreeRemove(root, worktree);
  }
  await deps.process.run('git', ['worktree', 'prune'], root);
  const added = await deps.process.run(
    'git',
    ['worktree', 'add', '-B', info.headBranch, worktree, headRef],
    root,
  );
  if (added.exitCode !== 0) {
    return {
      ...base,
      status: 'failed',
      reason: added.stderr.trim() || 'failed to create rebase worktree',
    };
  }

  let outcome: 'clean' | 'conflict';
  try {
    outcome = await deps.git.rebase(worktree, baseRef);
  } catch (error) {
    await deps.git.worktreeRemove(root, worktree).catch(() => undefined);
    return {
      ...base,
      status: 'failed',
      reason: error instanceof Error ? error.message : String(error),
    };
  }

  if (outcome === 'clean') {
    try {
      const worktreeHook = resolved.line.changeover.worktree;
      if (worktreeHook !== undefined) {
        const failure = await runCommands(
          deps,
          worktree,
          worktreeHook.exec,
          'changeover.worktree',
        );
        if (failure !== null) {
          return { ...base, status: 'failed', reason: failure };
        }
      }
      const gateFailure = await runCommands(
        deps,
        worktree,
        checksOfLine(resolved.line),
        'quality-gate',
      );
      if (gateFailure !== null) {
        return { ...base, status: 'failed', reason: gateFailure };
      }
      const mergeBase = await deps.git.mergeBase(worktree, baseRef);
      const commits = await deps.git.commitsSince(worktree, mergeBase);
      const findings = outgoingFindings(commits, []);
      if (findings.length > 0) {
        return {
          ...base,
          status: 'failed',
          reason: `secret found, nothing pushed: ${describeFindings(findings)}`,
        };
      }
      await deps.git.push(worktree, info.headBranch, replacesSha);
      return { ...base, status: 'rebased-clean' };
    } catch (error) {
      return {
        ...base,
        status: 'failed',
        reason: error instanceof Error ? error.message : String(error),
      };
    } finally {
      await deps.git.worktreeRemove(root, worktree).catch(() => undefined);
    }
  }

  const conflictOut = await deps.process.run(
    'git',
    ['diff', '--name-only', '--diff-filter=U'],
    worktree,
  );
  const logOut = await deps.process.run(
    'git',
    ['log', '--oneline', `${baseRef}..${replacesSha}`],
    root,
  );
  const order = conflictOrderOf(
    info,
    resolved.name,
    linesFrom(conflictOut.stdout),
    linesFrom(logOut.stdout),
    { issueNumber, issueUrl },
  );
  if (!(await ensureHerdrRunning(deps, root, herdrState))) {
    return {
      ...base,
      status: 'failed',
      reason: 'herdr-core server is not running (run `hc server start`)',
    };
  }
  const code = await submitAndFollowOrder(deps, order, {
    deliver: true,
    baseRef: info.baseBranch,
    branch: info.headBranch,
    replacesSha,
    skipOrderRemoval: true,
    ...(resolved.fallbackLine !== undefined
      ? { fallbackLine: resolved.fallbackLine }
      : {}),
  });
  return code === EXIT.ok
    ? { ...base, status: 'rebased-agent' }
    : { ...base, status: 'failed', reason: 'rebase line failed' };
};

const emitReport = (
  deps: CliDeps,
  report: RebaseReport,
  json: boolean,
): void => {
  if (json) {
    deps.out(JSON.stringify(report, null, 2));
    return;
  }
  if (report.entries.length === 0) {
    deps.out('nothing to rebase');
    return;
  }
  const lines = report.entries.map((entry) => {
    const label =
      entry.slug === undefined
        ? `PR #${entry.pr} (${entry.branch})`
        : `${entry.slug} (PR #${entry.pr})`;
    return entry.reason === undefined
      ? `${label}: ${entry.status}`
      : `${label}: ${entry.status} (${entry.reason})`;
  });
  deps.out(lines.join('\n'));
};

export const runRebase = async (
  deps: CliDeps,
  target: string | undefined,
  options: RebaseOptions,
): Promise<number> => {
  const root = realpathSync(await repoRootOf(deps));
  const manifest = await manifestOf(deps, root);
  const resolved = resolveRebaseLine(root, manifest, options.line);
  const { explicit, targets } = await resolveTargets(
    deps,
    root,
    manifest,
    target,
  );

  if (options.dryRun) {
    const entries = targets.map((item) => dryRunEntry(item, explicit));
    emitReport(deps, { dryRun: true, entries }, options.json);
    return EXIT.ok;
  }

  const herdrState: HerdrState = {
    checked: false,
    ok: false,
  };
  const entries: RebaseEntry[] = [];
  for (const item of targets) {
    entries.push(
      await rebaseTarget(deps, root, resolved, item, explicit, herdrState),
    );
  }
  emitReport(deps, { dryRun: false, entries }, options.json);
  return entries.some((entry) => entry.status === 'failed')
    ? EXIT.refused
    : EXIT.ok;
};
