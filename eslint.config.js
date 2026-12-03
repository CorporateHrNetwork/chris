import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{js,jsx,cjs,mjs}'],
    extends: [js.configs.recommended],
    languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
  },
  {
    files: ['src/**/*.{js,jsx}'],
    extends: [reactHooks.configs.flat.recommended, reactRefresh.configs.vite],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['backend/**/*.{js,cjs,mjs}', 'tools/**/*.{js,cjs,mjs}', 'tests/**/*.{js,cjs,mjs}', '*.config.{js,mjs,cjs}'],
    languageOptions: { globals: globals.node },
  },
  {
    files: [
      'backend/tests/**/*.{js,mjs}', 'tests/**/*.{js,mjs}',
      'backend/scripts/rehearse-performance-browser.cjs',
      'backend/scripts/rehearse-performance-evaluation.cjs',
    ],
    languageOptions: {
      globals: { ...globals.node, window: 'readonly', document: 'readonly', localStorage: 'readonly', sessionStorage: 'readonly' },
    },
  },
])
