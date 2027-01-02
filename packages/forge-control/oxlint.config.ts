import { defineConfig } from 'oxlint';
import { baseConfig } from '@repo/oxlint-config/base';

const FORBIDDEN_IMPORTS = [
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
              message: 'forge-control must not import runtime or app packages',
            })),
          },
        ],
      },
    },
  ],
});
