import { defineConfig } from 'oxlint';
import { baseConfig } from '@repo/oxlint-config/base';

export default defineConfig({
  extends: [baseConfig],
  overrides: [
    {
      files: ['src/**/*.ts'],
      rules: {
        'func-style': ['error', 'expression', { allowArrowFunctions: true }],
        'prefer-arrow-callback': 'error',
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: ['node:*', 'bun:*', 'hono', 'hono/*'],
                message: 'zod-contract-kit must stay client-safe.',
              },
            ],
          },
        ],
      },
    },
  ],
});
