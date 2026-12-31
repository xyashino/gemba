import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ForgePort } from '@repo/cell/ports/forge.port';
import type { GitPort } from '@repo/cell/ports/git.port';
import { MANIFEST_PATH } from '@repo/line/runtime-paths';
import { EXIT } from '#domain/exit-codes.ts';
import { runTestPr } from '../cli/commands/test.ts';
import type { CliDeps } from '../cli/context.ts';

const PR_URL = 'https://example.invalid/pr/7';
const ISSUE_URL = 'https://example.invalid/issues/9';
const tempDirs: string[] = [];

const makeDeps = (config: Record<string, unknown>) => {
  const repo = mkdtempSync(join(tmpdir(), 'genba-test-pr-'));
  tempDirs.push(repo);
  const manifestPath = join(repo, MANIFEST_PATH);
  mkdirSync(dirname(manifestPath), { recursive: true });
  writeFileSync(manifestPath, JSON.stringify({ project: 'demo', ...config }));
  const stdout: string[] = [];
  const stderr: string[] = [];
  const publishPr = vi.fn(async () => ({
    url: PR_URL,
    number: 7,
    warnings: [],
  }));
  const upsertAndonIssue = vi.fn(async () => ({
    url: ISSUE_URL,
    number: 9,
    warnings: [],
  }));
  const process: Partial<CliDeps['process']> = {
    run: async () => ({
      exitCode: 0,
      stdout: `${repo}/.git\n`,
      stderr: '',
    }),
  };
  const git: Partial<GitPort> = {
    remoteUrl: async () => 'https://example.invalid/org/repo.git',
    hasAuthorIdentity: async () => true,
    excludeLocally: async () => undefined,
    worktreeAdd: async () => undefined,
    headSha: async () => 'base-sha',
    commitAll: async () => undefined,
    commitsSince: async () => [],
    push: async () => undefined,
    worktreeRemove: async () => undefined,
    deleteBranch: async () => undefined,
  };
  const forge: Partial<ForgePort> = { publishPr, upsertAndonIssue };
  const deps: Partial<CliDeps> = {
    cwd: repo,
    process: process as CliDeps['process'],
    git: git as GitPort,
    forgeOf: () => forge as ForgePort,
    out: (line) => stdout.push(line),
    err: (line) => stderr.push(line),
  };
  return {
    deps: deps as CliDeps,
    stdout,
    stderr,
    publishPr,
    upsertAndonIssue,
  };
};

describe('genba test pr', () => {
  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('skips Andon issue checks when git.issues is false in json mode', async () => {
    const ctx = makeDeps({ git: { issues: false } });

    const code = await runTestPr(ctx.deps, { json: true });

    expect(code).toBe(EXIT.ok);
    expect(ctx.publishPr).toHaveBeenCalledTimes(2);
    expect(ctx.upsertAndonIssue).not.toHaveBeenCalled();
    const output = JSON.parse(ctx.stdout[0]!) as Record<string, unknown>;
    expect(output).toMatchObject({
      url: PR_URL,
      number: 7,
      issueUrl: null,
      title: 'test(gemba): test PR to delete',
    });
    expect(output['branch']).toMatch(/^test\/genba-[0-9a-f]{8}$/);
  });

  it('prints PR-only cleanup text when git.issues is false', async () => {
    const ctx = makeDeps({ git: { issues: false } });

    const code = await runTestPr(ctx.deps, { json: false });

    expect(code).toBe(EXIT.ok);
    expect(ctx.upsertAndonIssue).not.toHaveBeenCalled();
    expect(ctx.stdout[0]).toMatch(
      new RegExp(
        `^updated ${PR_URL}: close it, delete branch test/genba-[0-9a-f]{8}$`,
      ),
    );
  });

  it('fails when PR update opens a duplicate with git.issues disabled', async () => {
    const ctx = makeDeps({ git: { issues: false } });
    ctx.publishPr
      .mockResolvedValueOnce({ url: PR_URL, number: 7, warnings: [] })
      .mockResolvedValueOnce({
        url: 'https://example.invalid/pr/8',
        number: 8,
        warnings: [],
      });

    await expect(runTestPr(ctx.deps, { json: false })).rejects.toThrow(
      'an update opened a duplicate: close both copies',
    );
    expect(ctx.upsertAndonIssue).not.toHaveBeenCalled();
  });

  it('checks both PR and Andon issue by default', async () => {
    const ctx = makeDeps({});

    const code = await runTestPr(ctx.deps, { json: true });

    expect(code).toBe(EXIT.ok);
    expect(ctx.publishPr).toHaveBeenCalledTimes(2);
    expect(ctx.upsertAndonIssue).toHaveBeenCalledTimes(2);
    expect(JSON.parse(ctx.stdout[0]!)).toMatchObject({
      url: PR_URL,
      number: 7,
      issueUrl: ISSUE_URL,
    });
  });

  it('prints PR and issue cleanup text when git.issues is true', async () => {
    const ctx = makeDeps({ git: { issues: true } });

    const code = await runTestPr(ctx.deps, { json: false });

    expect(code).toBe(EXIT.ok);
    expect(ctx.upsertAndonIssue).toHaveBeenCalledTimes(2);
    expect(ctx.stdout[0]).toMatch(
      new RegExp(
        `^updated ${PR_URL} and ${ISSUE_URL}: close both, delete branch test/genba-[0-9a-f]{8}$`,
      ),
    );
  });

  it('fails when issue update opens a duplicate with git.issues enabled', async () => {
    const ctx = makeDeps({ git: { issues: true } });
    ctx.upsertAndonIssue
      .mockResolvedValueOnce({ url: ISSUE_URL, number: 9, warnings: [] })
      .mockResolvedValueOnce({
        url: 'https://example.invalid/issues/10',
        number: 10,
        warnings: [],
      });

    await expect(runTestPr(ctx.deps, { json: false })).rejects.toThrow(
      'an update opened a duplicate: close both copies',
    );
  });
});
