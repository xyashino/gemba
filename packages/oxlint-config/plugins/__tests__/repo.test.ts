import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import repoPlugin from '../repo.ts';

type Reported = {
  message: string;
};

const createContext = (overrides: {
  filename?: string;
  cwd?: string;
  options?: Array<{ allow?: string[] }>;
}) => {
  const reports: Reported[] = [];
  return {
    reports,
    context: {
      ...overrides,
      report: (descriptor: { node: unknown; message: string }) => {
        reports.push({ message: descriptor.message });
      },
    },
  };
};

const tempDirs: string[] = [];

const makeTempTurbo = (config: Record<string, unknown>): string => {
  const dir = mkdtempSync(join(tmpdir(), 'oxlint-repo-plugin-'));
  tempDirs.push(dir);
  writeFileSync(join(dir, 'turbo.json'), JSON.stringify(config), 'utf8');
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
