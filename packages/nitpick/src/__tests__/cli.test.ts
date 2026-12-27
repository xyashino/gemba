import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { argv } = process;
let errors: string[];
let dirs: string[];

beforeEach(() => {
  errors = [];
  dirs = [];
  vi.spyOn(console, 'error').mockImplementation((message: string) => {
    errors.push(String(message));
  });
});

afterEach(async () => {
  process.argv = argv;
  vi.restoreAllMocks();
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});

const project = async (configSource: string): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), 'nitpick-cli-'));
  dirs.push(root);
  await mkdir(join(root, '.nitpick'), { recursive: true });
  await writeFile(join(root, '.nitpick', 'config.ts'), configSource);
  execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'ignore' });
  return root;
};

const nitpick = async (cwd: string, ...args: string[]) => {
  vi.resetModules();
  process.argv = ['node', 'nitpick', ...args];
  vi.spyOn(process, 'cwd').mockReturnValue(cwd);
  const exit = vi
    .spyOn(process, 'exit')
    .mockImplementation(() => undefined as never);
  await import('../cli.ts');
  return exit.mock.lastCall?.[0];
};

describe('Nitpick command works when', () => {
  it('syncs the project it is started in, then the check passes', async () => {
    const root = await project(
      `export default { rules: { g: { r: { doc: 'do r' } } } };`,
    );

    expect(await nitpick(root, '--sync')).toBe(0);
    expect(await readFile(join(root, '.ai', 'rules', 'g.md'), 'utf8')).toBe(
      '## G\n\n1. do r\n',
    );
    expect(await nitpick(root, '--check')).toBe(0);
  });

  it('exits with the code of the failure', async () => {
    const root = await project(`export default { rules: {} };`);

    expect(await nitpick(root, '--check')).toBe(1);
    expect(await nitpick(root, '--bogus')).toBe(2);
    expect(errors.join('\n')).toContain('Usage: nitpick');
  });
});
