import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/dist-e2e/**', '**/playwright-report/**', '**/test-results/**', '**/node_modules/**', '**/coverage/**', 'apps/api/prisma/migrations/**', '**/*.js', '**/*.cjs'] },
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'error',
      'no-console': ['warn', { allow: ['warn', 'error'] }],
    },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: { ...reactHooks.configs.recommended.rules },
  },
  {
    files: ['apps/api/**/*.ts', 'packages/**/*.ts'],
    languageOptions: { globals: globals.node },
  },
  // Command-line scripts and test harnesses talk to the terminal.
  { files: ['apps/api/prisma/*.ts', 'apps/api/test/**', 'apps/web/e2e/**', 'load-tests/**'], rules: { 'no-console': 'off' } },
  { files: ['apps/web/e2e/**', 'apps/web/playwright.config.ts', 'load-tests/**'], languageOptions: { globals: globals.node } },
);
