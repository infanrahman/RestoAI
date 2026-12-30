import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores([
    '**/dist/**',
    '**/dist-electron/**',
    '**/release/**',
    '**/build/**',
    '**/build-cache/**',
    '**/.cache/**',
    '**/android/**',
    '**/ios/**',
    '**/secrets/**',
    '**/_archive/**',
    '**/scratch/**',
    '**/node_modules/**',
  ]),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    rules: {
      // The codebase uses explicit `any` in many database rows, IPC payloads and
      // legacy helpers (about 800 places). Replacing them needs a wide type
      // refactor, so the rule is off here. Do not add new `any` casts if a
      // real type is easy to write.
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' },
      ],
      'react-refresh/only-export-components': 'warn',
      // React Compiler checks from eslint-plugin-react-hooks v7.
      // They describe optimization hints, not crashes, so keep them as warnings.
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/immutability': 'warn',
      'react-hooks/purity': 'warn',
      'react-hooks/globals': 'warn',
      'react-hooks/preserve-manual-memoization': 'warn',
    },
  },
  {
    // Electron main-process code is compiled to CommonJS and uses dynamic require().
    files: ['electron/**/*.ts'],
    rules: {
      '@typescript-eslint/no-require-imports': 'warn',
    },
  },
])
