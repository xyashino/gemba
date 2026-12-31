import { fileURLToPath } from 'node:url';
import { defineConfig } from 'oxlint';

const REPO_PLUGIN = fileURLToPath(
  new URL('./plugins/repo.ts', import.meta.url),
);

export const baseConfig = defineConfig({
  plugins: ['eslint', 'typescript', 'unicorn', 'oxc'],
  jsPlugins: [{ name: 'repo', specifier: REPO_PLUGIN }],
  categories: {
    correctness: 'error',
  },
  env: {
    builtin: true,
  },
  ignorePatterns: ['**/dist/**', '**/coverage/**'],
  rules: {
    'no-case-declarations': 'error',
    'no-empty': 'error',
    'no-fallthrough': 'error',
    'no-prototype-builtins': 'error',
    'no-regex-spaces': 'error',
    'no-var': 'error',
    'prefer-const': 'error',
    'prefer-rest-params': 'error',
    'prefer-spread': 'error',
    'typescript/ban-ts-comment': 'error',
    'typescript/no-empty-object-type': 'error',
    'typescript/no-explicit-any': 'error',
    'typescript/no-namespace': 'error',
    'typescript/no-require-imports': 'error',
    'typescript/no-unnecessary-type-constraint': 'error',
    'typescript/no-unsafe-function-type': 'error',
    'repo/no-barrel-exports': 'error',
    'repo/no-comments': 'off',
    'repo/no-double-cast': 'error',
    'repo/no-undeclared-env-vars': 'error',
    'repo/require-readme': 'error',
  },
});
