import { defineConfig } from 'oxlint';
import { baseConfig } from '@repo/oxlint-config/base';

const forbid = (patterns: string[], message: string) => ({
  'no-restricted-imports': [
    'error' as const,
    { patterns: patterns.map((group) => ({ group: [group], message })) },
  ],
});

export default defineConfig({
  extends: [baseConfig],
  overrides: [
    {
      files: ['src/**/*.ts'],
      rules: forbid(
        ['@repo/gemba-herdr', '@repo/gemba-herdr/**'],
        'gemba core must stay headless and never import gemba-herdr',
      ),
    },
    {
      files: ['src/domain/**/*.ts'],
      rules: forbid(
        [
          '../cli/**',
          '\\#cli/**',
          '../operator/**',
          '\\#operator/**',
          '../standalone/**',
          '\\#standalone/**',
          '@repo/factory/**',
        ],
        'domain must stay pure and never import cli, operator, standalone, or the factory',
      ),
    },
    {
      files: ['src/operator/**/*.ts'],
      rules: forbid(
        ['@repo/cell/**', '@repo/factory/**'],
        'operator must stay a zero-state loopback client',
      ),
    },
    {
      files: ['src/cli/**/*.ts'],
      rules: forbid(
        ['@repo/factory/**'],
        'cli reaches the factory over its HTTP API only',
      ),
    },
  ],
});
