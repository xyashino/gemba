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
  ignorePatterns: ['dist/**', 'mods/**', 'src/modules/*/upstream/**'],
  overrides: [
    {
      files: ['src/**/*.ts', 'scripts/**/*.ts'],
      rules: forbid(
        [
          '@repo/genba-core',
          '@repo/genba-core/**',
          '@repo/factory',
          '@repo/factory/**',
          '@repo/cell',
          '@repo/cell/**',
        ],
        'genba-herdr must never import genba, factory, or cell',
      ),
    },
  ],
});
