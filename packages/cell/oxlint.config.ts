import { defineConfig } from 'oxlint';
import { baseConfig } from '@repo/oxlint-config/base';

const restricted = (patterns: string[], message: string) => ({
  'no-restricted-imports': [
    'error' as const,
    { patterns: patterns.map((group) => ({ group: [group], message })) },
  ],
});

const OTHER_RUNTIMES = [
  '@repo/factory/**',
  '@repo/sqlite-kit/**',
  '@repo/genba-core/**',
];

const DOMAIN_IO = [
  '**/adapters/**',
  '\\#adapters/**',
  '**/runtime/**',
  '\\#runtime/**',
  'node:fs',
  'node:fs/*',
  'node:child_process',
  'node:net',
  'node:http',
  'node:os',
  'node:crypto',
  'bun',
  'bun:*',
];

export default defineConfig({
  extends: [baseConfig],
  overrides: [
    {
      files: ['src/**/*.ts'],
      rules: restricted(
        OTHER_RUNTIMES,
        'cell never imports the factory, its storage, or the app that hosts it',
      ),
    },
    {
      files: ['src/domain/**/*.ts'],
      rules: restricted(
        [...OTHER_RUNTIMES, ...DOMAIN_IO],
        'domain must stay pure: no adapters, runtimes, or node I/O',
      ),
    },
  ],
});
