import { defineConfig } from 'oxlint';
import { baseConfig } from '@repo/oxlint-config/base';

const FORBIDDEN_IMPORTS = [
  'node:*',
  'bun',
  'bun:*',
  '@repo/factory/**',
  '@repo/cell/**',
  '@repo/os-kit/**',
  '@repo/forge/**',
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
                'factory-client must stay zero-Node-IO and transport-agnostic',
            })),
          },
        ],
      },
    },
  ],
});
