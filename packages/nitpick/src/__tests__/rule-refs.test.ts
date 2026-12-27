import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { config } from '../config.ts';
import { buildDocs } from '../docs.ts';
import { decisionLog } from '../rules/decision-log.ts';
import { richCommit } from '../rules/rich-commit.ts';

const dirs: string[] = [];

afterEach(async () => {
  while (dirs.length > 0) {
    await rm(dirs.pop()!, { recursive: true, force: true });
  }
});

describe('Rule refs, group refs, and optional importance work when', () => {
  it('resolves group refs, omits importance when unset, and keeps unlisted rule refs out of Reference files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nitpick-refs-'));
    dirs.push(root);
    await writeFile(join(root, 'guide.md'), '# Guide\n\nFollow steps.\n');
    await writeFile(join(root, 'rule.md'), 'See {{ref:guide}}.\n');

    const docs = buildDocs(
      config({
        entry: { doc: ({ ref }) => `Check ${ref('git')}.` },
        rules: {
          git: {
            commit: {
              doc: { file: './rule.md' },
              refs: { guide: { file: './guide.md', listed: false } },
            },
          },
        },
      }),
      root,
      root,
    );

    expect(docs.problems).toEqual([]);
    const entry = String(docs.files.get(join(root, '.ai', 'AGENTS.md')));
    expect(entry).toContain('Check [git](rules/git.md).');
    expect(entry).not.toContain('## Reference files');
    expect(String(docs.files.get(join(root, '.ai', 'rules', 'git.md')))).toBe(
      '## Git\n\n1. [commit](commit.md)\n',
    );
    expect(
      String(docs.files.get(join(root, '.ai', 'rules', 'commit.md'))),
    ).toContain('See [guide](../references/guide.md).');
    expect(
      String(docs.files.get(join(root, '.ai', 'references', 'guide.md'))),
    ).toContain('# Guide');
  });

  it('splits decision-log and rich-commit rules from their full templates', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nitpick-templates-'));
    dirs.push(root);

    const docs = buildDocs(
      config({
        rules: {
          git: { 'rich-commit': richCommit },
          general: { 'decision-log': decisionLog({ scopes: [/^repo$/] }) },
        },
      }),
      root,
      root,
    );

    expect(docs.problems).toEqual([]);
    const commitRule = String(
      docs.files.get(join(root, '.ai', 'rules', 'rich-commit.md')),
    );
    const commitTemplate = String(
      docs.files.get(
        join(root, '.ai', 'references', 'rich-commit-template.md'),
      ),
    );
    const adrRule = String(
      docs.files.get(join(root, '.ai', 'rules', 'decision-log.md')),
    );
    const adrTemplate = String(
      docs.files.get(
        join(root, '.ai', 'references', 'decision-log-template.md'),
      ),
    );

    expect(commitRule).toContain(
      '[rich-commit-template](../references/rich-commit-template.md)',
    );
    expect(commitTemplate).toContain('Strict format:');
    expect(adrRule).toContain(
      '[decision-log-template](../references/decision-log-template.md)',
    );
    expect(adrTemplate).toContain('required `scope`:');
  });
});
