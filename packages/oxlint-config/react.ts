import { defineConfig } from 'oxlint';
import { baseConfig } from './base.ts';

export const reactConfig = defineConfig({
  extends: [baseConfig],
  plugins: ['react'],
  env: {
    browser: true,
    serviceworker: true,
  },
  rules: {
    'react/react-in-jsx-scope': 'off',
    'react-hooks/rules-of-hooks': 'error',
    'react-hooks/exhaustive-deps': 'warn',
    'no-unused-vars': [
      'error',
      {
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^_',
        caughtErrorsIgnorePattern: '^_',
      },
    ],
  },
});
