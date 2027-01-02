import { defineConfig } from 'oxlint';
import { baseConfig } from '@repo/oxlint-config/base';

const FORBIDDEN_IMPORTS = [
  'node:*',
  'bun',
  'bun:*',
  '@repo/forge',
  '@repo/forge/**',
  '@repo/factory',
  '@repo/factory/**',
  '@repo/cell',
  '@repo/cell/**',
  '@repo/gemba-core',
  '@repo/gemba-core/**',
];

export default defineConfig({
  extends: [baseConfig],
  overrides: [
    {
      files: ['src/**/*.ts'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: FORBIDDEN_IMPORTS.map((group) => ({
              group: [group],
              message:
                'fleet must stay pure, zero-Node-IO, and decoupled from runtime packages',
            })),
          },
        ],
      },
    },
  ],
});
