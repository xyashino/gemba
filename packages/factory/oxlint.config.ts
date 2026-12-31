import { defineConfig } from 'oxlint';
import { baseConfig } from '@repo/oxlint-config/base';

const HTTP = {
  group: ['hono', 'hono/*'],
  message: 'Only app.ts and adapters import Hono.',
};

const ADAPTERS = {
  group: ['**/adapters/**', '\\#adapters/**'],
  message: 'Inner layers depend on ports, never on adapters.',
};

const GENBA = {
  group: ['@repo/gemba-core', '@repo/gemba-core/**'],
  message: 'The factory never imports the app that hosts it.',
};

const REACTIVE = {
  group: ['rxjs', 'rxjs/*', '@repo/eda', '@repo/eda/*'],
  message:
    'RxJS and @repo/eda stay in adapters, outside domain and application.',
};

const restricted = (patterns: Array<{ group: string[]; message: string }>) => ({
  'no-restricted-imports': ['error' as const, { patterns }],
});

export default defineConfig({
  extends: [baseConfig],
  overrides: [
    { files: ['src/**/*.ts', 'test/**/*.ts'], rules: restricted([GENBA]) },
    {
      files: ['src/domain/**/*.ts'],
      excludeFiles: ['src/domain/**/__tests__/**'],
      rules: restricted([
        GENBA,
        HTTP,
        ADAPTERS,
        REACTIVE,
        {
          group: [
            'drizzle-orm',
            'drizzle-orm/*',
            'bun:sqlite',
            'node:*',
            '@repo/os-kit/**',
            '**/db/**',
            '\\#db/**',
            '**/application/**',
            '\\#application/**',
          ],
          message: 'The domain is pure: no I/O, database, or application code.',
        },
      ]),
    },
    {
      files: ['src/application/**/*.ts'],
      rules: restricted([GENBA, HTTP, ADAPTERS, REACTIVE]),
    },
    {
      files: ['src/application/core/procedure.ts'],
      rules: restricted([
        GENBA,
        HTTP,
        ADAPTERS,
        REACTIVE,
        {
          group: [
            'zod',
            'zod/*',
            './schema/**',
            '\\#application/core/schema/**',
          ],
          message:
            'The procedure engine stays schema-agnostic; keep Zod in core/schema/.',
        },
      ]),
    },
    {
      files: ['src/db/**/*.ts'],
      rules: restricted([
        GENBA,
        HTTP,
        ADAPTERS,
        REACTIVE,
        {
          group: ['**/application/**', '\\#application/**'],
          message: 'The database never calls procedures.',
        },
      ]),
    },
  ],
});
