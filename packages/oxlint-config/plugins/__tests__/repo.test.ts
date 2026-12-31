import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import repoPlugin from '../repo.ts';

const PLUGIN_PATH = fileURLToPath(new URL('../repo.ts', import.meta.url));
const OXLINT_BIN = resolve(dirname(PLUGIN_PATH), '../node_modules/.bin/oxlint');

const tempDirs: string[] = [];

type CommentLoc = {
  start: { line: number; column: number };
  end: { line: number; column: number };
};

type CommentToken = {
  type: 'Line' | 'Block' | 'Shebang';
  value: string;
  loc: CommentLoc;
};

type Reported = {
  message: string;
  loc?: CommentLoc;
};

const createContext = (overrides: {
  filename?: string;
  cwd?: string;
  options?: Array<{ allow?: string[] }>;
  comments?: CommentToken[];
}) => {
  const reports: Reported[] = [];
  const { comments, ...rest } = overrides;
  return {
    reports,
    context: {
      ...rest,
      ...(comments ? { sourceCode: { getAllComments: () => comments } } : {}),
      report: (descriptor: {
        node?: unknown;
        loc?: CommentLoc;
        message: string;
      }) => {
        reports.push({ message: descriptor.message, loc: descriptor.loc });
      },
    },
  };
};

const commentAt = (
  line: number,
  type: CommentToken['type'],
  value: string,
): CommentToken => ({
  type,
  value,
  loc: {
    start: { line, column: 0 },
    end: { line, column: value.length + 2 },
  },
});

const makeTempTurbo = (config: Record<string, unknown>): string => {
  const dir = mkdtempSync(join(tmpdir(), 'oxlint-repo-plugin-'));
  tempDirs.push(dir);
  writeFileSync(join(dir, 'turbo.json'), JSON.stringify(config), 'utf8');
  return dir;
};

const makeTempPackage = (readme?: string): string => {
  const dir = mkdtempSync(join(tmpdir(), 'oxlint-readme-'));
  tempDirs.push(dir);
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'tmp' }));
  mkdirSync(join(dir, 'src'), { recursive: true });
  if (readme !== undefined) {
    writeFileSync(join(dir, 'README.md'), readme, 'utf8');
  }
  return dir;
};

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('repo/no-barrel-exports', () => {
  it('flags export-all declarations', () => {
    const { context, reports } = createContext({});
    const visitor = repoPlugin.rules['no-barrel-exports'].create(context);

    visitor.ExportAllDeclaration({ type: 'ExportAllDeclaration' });

    expect(reports).toHaveLength(1);
    expect(reports[0]?.message).toContain('Barrel exports');
  });

  it('flags named re-exports with a source', () => {
    const { context, reports } = createContext({});
    const visitor = repoPlugin.rules['no-barrel-exports'].create(context);

    visitor.ExportNamedDeclaration({
      type: 'ExportNamedDeclaration',
      source: { type: 'Literal', value: './foo.ts' },
    });

    expect(reports).toHaveLength(1);
    expect(reports[0]?.message).toContain('Barrel exports');
  });

  it('allows local named exports without a source', () => {
    const { context, reports } = createContext({});
    const visitor = repoPlugin.rules['no-barrel-exports'].create(context);

    visitor.ExportNamedDeclaration({
      type: 'ExportNamedDeclaration',
      source: null,
    });

    expect(reports).toHaveLength(0);
  });
});

describe('repo/no-double-cast', () => {
  it('flags `as unknown as T` expressions', () => {
    const { context, reports } = createContext({});
    const visitor = repoPlugin.rules['no-double-cast'].create(context);

    visitor.TSAsExpression({
      type: 'TSAsExpression',
      expression: {
        type: 'TSAsExpression',
        typeAnnotation: { type: 'TSUnknownKeyword' },
      },
    });

    expect(reports).toHaveLength(1);
    expect(reports[0]?.message).toContain('as unknown as');
  });

  it('allows single casts and casts from non-unknown types', () => {
    const { context, reports } = createContext({});
    const visitor = repoPlugin.rules['no-double-cast'].create(context);

    visitor.TSAsExpression({
      type: 'TSAsExpression',
      expression: { type: 'Identifier', name: 'value' },
    });
    visitor.TSAsExpression({
      type: 'TSAsExpression',
      expression: {
        type: 'TSAsExpression',
        typeAnnotation: { type: 'TSStringKeyword' },
      },
    });

    expect(reports).toHaveLength(0);
  });
});

describe('repo/no-undeclared-env-vars', () => {
  const processEnvNode = {
    type: 'MemberExpression',
    object: { type: 'Identifier', name: 'process' },
    computed: false,
    property: { type: 'Identifier', name: 'env' },
  };

  it('allows env vars declared in turbo.json and built-in NODE_ENV', () => {
    const dir = makeTempTurbo({
      globalEnv: ['CI'],
      globalPassThroughEnv: ['TMPDIR'],
      tasks: {
        build: { env: ['BUILD_FLAG'], passThroughEnv: ['HOST_TOOL'] },
      },
    });
    const { context, reports } = createContext({
      filename: join(dir, 'src', 'index.ts'),
    });
    const visitor = repoPlugin.rules['no-undeclared-env-vars'].create(context);

    for (const name of [
      'CI',
      'TMPDIR',
      'BUILD_FLAG',
      'HOST_TOOL',
      'NODE_ENV',
    ]) {
      visitor.MemberExpression({
        type: 'MemberExpression',
        object: processEnvNode,
        computed: false,
        property: { type: 'Identifier', name },
      });
    }

    expect(reports).toHaveLength(0);
  });

  it('flags undeclared dot and bracket process.env reads', () => {
    const dir = makeTempTurbo({ globalEnv: ['CI'] });
    const { context, reports } = createContext({
      filename: join(dir, 'src', 'index.ts'),
    });
    const visitor = repoPlugin.rules['no-undeclared-env-vars'].create(context);

    visitor.MemberExpression({
      type: 'MemberExpression',
      object: processEnvNode,
      computed: false,
      property: { type: 'Identifier', name: 'SECRET_TOKEN' },
    });
    visitor.MemberExpression({
      type: 'MemberExpression',
      object: processEnvNode,
      computed: true,
      property: { type: 'Literal', value: 'UNLISTED_VAR' },
    });

    expect(reports).toHaveLength(2);
    expect(reports[0]?.message).toContain('SECRET_TOKEN');
    expect(reports[1]?.message).toContain('UNLISTED_VAR');
  });

  it('respects rule allow option and ignores dynamic keys', () => {
    const dir = makeTempTurbo({ globalEnv: [] });
    const { context, reports } = createContext({
      filename: join(dir, 'src', 'index.ts'),
      options: [{ allow: ['ALLOWED_EXTRA'] }],
    });
    const visitor = repoPlugin.rules['no-undeclared-env-vars'].create(context);

    visitor.MemberExpression({
      type: 'MemberExpression',
      object: processEnvNode,
      computed: false,
      property: { type: 'Identifier', name: 'ALLOWED_EXTRA' },
    });
    visitor.MemberExpression({
      type: 'MemberExpression',
      object: processEnvNode,
      computed: true,
      property: { type: 'Identifier', name: 'dynamicKey' },
    });

    expect(reports).toHaveLength(0);
  });
});

describe('repo/no-comments', () => {
  it('flags line, block, and JSDoc comments', () => {
    const { context, reports } = createContext({
      comments: [
        commentAt(1, 'Line', ' explains obvious code'),
        commentAt(2, 'Block', ' inline block '),
        commentAt(3, 'Block', '* Returns user name. '),
      ],
    });
    const visitor = repoPlugin.rules['no-comments'].create(context);

    visitor.Program();

    expect(reports).toHaveLength(3);
    expect(reports.map((report) => report.loc?.start.line)).toEqual([1, 2, 3]);
    expect(reports[0]?.message).toContain(
      'oxlint-disable-next-line repo/no-comments',
    );
  });

  it('allows tooling directives and shebang tokens', () => {
    const { context, reports } = createContext({
      comments: [
        commentAt(1, 'Shebang', '/usr/bin/env bun'),
        commentAt(2, 'Line', ' @ts-expect-error legacy type'),
        commentAt(3, 'Line', ' @ts-ignore'),
        commentAt(4, 'Line', ' @ts-nocheck'),
        commentAt(5, 'Line', '/ <reference types="node" />'),
        commentAt(
          6,
          'Line',
          ' oxlint-disable-next-line repo/no-comments -- why',
        ),
        commentAt(7, 'Block', ' oxlint-disable no-console '),
        commentAt(8, 'Block', ' oxlint-enable no-console '),
        commentAt(9, 'Line', ' eslint-disable-next-line no-alert'),
        commentAt(10, 'Line', ' prettier-ignore'),
        commentAt(11, 'Block', ' v8 ignore next '),
        commentAt(12, 'Block', ' c8 ignore start '),
        commentAt(13, 'Block', ' istanbul ignore next '),
      ],
    });
    const visitor = repoPlugin.rules['no-comments'].create(context);

    visitor.Program();

    expect(reports).toHaveLength(0);
  });

  it('reports violations and honors oxlint-disable-next-line in oxlint CLI', () => {
    const dir = mkdtempSync(join(tmpdir(), 'oxlint-no-comments-'));
    tempDirs.push(dir);
    const configPath = join(dir, 'oxlint.config.json');
    const fixturePath = join(dir, 'fixture.ts');
    writeFileSync(
      configPath,
      JSON.stringify({
        jsPlugins: [{ name: 'repo', specifier: PLUGIN_PATH }],
        rules: { 'repo/no-comments': 'error' },
      }),
      'utf8',
    );
    writeFileSync(
      fixturePath,
      [
        '#!/usr/bin/env bun',
        '/// <reference types="node" />',
        '// flagged line comment',
        '/* flagged block comment */',
        '/** flagged jsdoc */',
        '// oxlint-disable-next-line repo/no-comments -- platform quirk',
        '// suppressed comment',
        'export const value = 1;',
      ].join('\n') + '\n',
      'utf8',
    );

    const result = spawnSync(
      OXLINT_BIN,
      ['--config', configPath, '--format', 'json', fixturePath],
      { encoding: 'utf8' },
    );
    const parsed = JSON.parse(result.stdout) as {
      diagnostics: Array<{
        code: string;
        labels: Array<{ span: { line: number } }>;
      }>;
    };
    const commentLines = parsed.diagnostics
      .filter((diagnostic) => diagnostic.code === 'repo(no-comments)')
      .map((diagnostic) => diagnostic.labels[0]?.span.line);

    expect(result.status).toBe(1);
    expect(commentLines).toEqual([3, 4, 5]);
  });
});

describe('repo/require-readme', () => {
  it('passes when package has a non-empty README.md', () => {
    const dir = makeTempPackage('# Temp\n\nConcise package description.\n');
    const { context, reports } = createContext({
      filename: join(dir, 'src', 'index.ts'),
    });
    const visitor = repoPlugin.rules['require-readme'].create(context);

    visitor.Program?.({ type: 'Program' });

    expect(reports).toHaveLength(0);
  });

  it('reports once per package when README.md is missing', () => {
    const dir = makeTempPackage();
    const first = createContext({ filename: join(dir, 'src', 'a.ts') });
    const second = createContext({ filename: join(dir, 'src', 'b.ts') });

    repoPlugin.rules['require-readme']
      .create(first.context)
      .Program?.({ type: 'Program' });
    repoPlugin.rules['require-readme']
      .create(second.context)
      .Program?.({ type: 'Program' });

    expect(first.reports).toHaveLength(1);
    expect(first.reports[0]?.message).toContain('README.md');
    expect(second.reports).toHaveLength(0);
  });

  it('fails when README.md is empty or whitespace-only', () => {
    const emptyDir = makeTempPackage('');
    const whitespaceDir = makeTempPackage('   \n\t  \n');
    const empty = createContext({ filename: join(emptyDir, 'src', 'a.ts') });
    const whitespace = createContext({
      filename: join(whitespaceDir, 'src', 'a.ts'),
    });

    repoPlugin.rules['require-readme']
      .create(empty.context)
      .Program?.({ type: 'Program' });
    repoPlugin.rules['require-readme']
      .create(whitespace.context)
      .Program?.({ type: 'Program' });

    expect(empty.reports).toHaveLength(1);
    expect(empty.reports[0]?.message).toContain('README.md');
    expect(whitespace.reports).toHaveLength(1);
    expect(whitespace.reports[0]?.message).toContain('README.md');
  });

  it('ignores files outside any package.json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'oxlint-no-pkg-'));
    tempDirs.push(dir);
    const { context, reports } = createContext({
      filename: join(dir, 'script.ts'),
    });
    const visitor = repoPlugin.rules['require-readme'].create(context);

    visitor.Program?.({ type: 'Program' });

    expect(reports).toHaveLength(0);
  });
});
